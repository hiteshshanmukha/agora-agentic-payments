// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";

/// @title ERC-8004 Reputation Registry
/// @notice Records signed, fixed-point feedback from clients about agents and exposes
///         on-chain aggregation so smart contracts (and our orchestrator) can rank
///         agents by reputation before paying them via x402.
contract ReputationRegistry {
    struct Feedback {
        int128 value;
        uint8 valueDecimals;
        string tag1;
        string tag2;
        bool isRevoked;
    }

    IIdentityRegistry private immutable _identityRegistry;

    /// @dev agentId => client => feedbacks (feedbackIndex is 1-based = array position + 1)
    mapping(uint256 => mapping(address => Feedback[])) private _feedback;
    /// @dev agentId => unique client list
    mapping(uint256 => address[]) private _clients;
    mapping(uint256 => mapping(address => bool)) private _isClient;
    /// @dev keccak(agentId, client, feedbackIndex) => responders
    mapping(bytes32 => address[]) private _responders;

    event NewFeedback(
        uint256 indexed agentId,
        address indexed clientAddress,
        uint64 feedbackIndex,
        int128 value,
        uint8 valueDecimals,
        string indexed indexedTag1,
        string tag1,
        string tag2,
        string endpoint,
        string feedbackURI,
        bytes32 feedbackHash
    );
    event FeedbackRevoked(
        uint256 indexed agentId,
        address indexed clientAddress,
        uint64 indexed feedbackIndex
    );
    event ResponseAppended(
        uint256 indexed agentId,
        address indexed clientAddress,
        uint64 feedbackIndex,
        address indexed responder,
        string responseURI,
        bytes32 responseHash
    );

    constructor(address identityRegistry_) {
        _identityRegistry = IIdentityRegistry(identityRegistry_);
    }

    function getIdentityRegistry() external view returns (address) {
        return address(_identityRegistry);
    }

    // --------------------------------------------------------------------- //
    //                            Give feedback                              //
    // --------------------------------------------------------------------- //

    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external {
        address owner = _identityRegistry.ownerOf(agentId); // reverts if agent unregistered
        require(msg.sender != owner, "Reputation: owner cannot self-rate");
        require(
            _identityRegistry.getApproved(agentId) != msg.sender &&
                !_identityRegistry.isApprovedForAll(owner, msg.sender),
            "Reputation: operator cannot self-rate"
        );
        require(valueDecimals <= 18, "Reputation: valueDecimals > 18");

        if (!_isClient[agentId][msg.sender]) {
            _isClient[agentId][msg.sender] = true;
            _clients[agentId].push(msg.sender);
        }

        _feedback[agentId][msg.sender].push(
            Feedback({value: value, valueDecimals: valueDecimals, tag1: tag1, tag2: tag2, isRevoked: false})
        );
        uint64 feedbackIndex = uint64(_feedback[agentId][msg.sender].length);

        emit NewFeedback(
            agentId,
            msg.sender,
            feedbackIndex,
            value,
            valueDecimals,
            tag1,
            tag1,
            tag2,
            endpoint,
            feedbackURI,
            feedbackHash
        );
    }

    function revokeFeedback(uint256 agentId, uint64 feedbackIndex) external {
        Feedback[] storage list = _feedback[agentId][msg.sender];
        require(feedbackIndex >= 1 && feedbackIndex <= list.length, "Reputation: bad index");
        Feedback storage fb = list[feedbackIndex - 1];
        require(!fb.isRevoked, "Reputation: already revoked");
        fb.isRevoked = true;
        emit FeedbackRevoked(agentId, msg.sender, feedbackIndex);
    }

    function appendResponse(
        uint256 agentId,
        address clientAddress,
        uint64 feedbackIndex,
        string calldata responseURI,
        bytes32 responseHash
    ) external {
        require(
            feedbackIndex >= 1 && feedbackIndex <= _feedback[agentId][clientAddress].length,
            "Reputation: bad index"
        );
        _responders[_responseKey(agentId, clientAddress, feedbackIndex)].push(msg.sender);
        emit ResponseAppended(agentId, clientAddress, feedbackIndex, msg.sender, responseURI, responseHash);
    }

    // --------------------------------------------------------------------- //
    //                            Read functions                             //
    // --------------------------------------------------------------------- //

    /// @notice Aggregate reputation across the given clients, normalized to 18 decimals.
    /// @dev clientAddresses MUST be non-empty (Sybil mitigation, per spec).
    function getSummary(
        uint256 agentId,
        address[] calldata clientAddresses,
        string calldata tag1,
        string calldata tag2
    ) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals) {
        require(clientAddresses.length > 0, "Reputation: clientAddresses required");
        int256 sum;
        uint64 n;
        for (uint256 c = 0; c < clientAddresses.length; c++) {
            Feedback[] storage list = _feedback[agentId][clientAddresses[c]];
            for (uint256 i = 0; i < list.length; i++) {
                Feedback storage fb = list[i];
                if (fb.isRevoked) continue;
                if (!_tagMatch(tag1, fb.tag1) || !_tagMatch(tag2, fb.tag2)) continue;
                sum += int256(fb.value) * int256(10 ** (18 - uint256(fb.valueDecimals)));
                n++;
            }
        }
        if (n == 0) return (0, 0, 18);
        return (n, int128(sum / int256(uint256(n))), 18);
    }

    function readFeedback(uint256 agentId, address clientAddress, uint64 feedbackIndex)
        external
        view
        returns (int128 value, uint8 valueDecimals, string memory tag1, string memory tag2, bool isRevoked)
    {
        require(
            feedbackIndex >= 1 && feedbackIndex <= _feedback[agentId][clientAddress].length,
            "Reputation: bad index"
        );
        Feedback storage fb = _feedback[agentId][clientAddress][feedbackIndex - 1];
        return (fb.value, fb.valueDecimals, fb.tag1, fb.tag2, fb.isRevoked);
    }

    function readAllFeedback(
        uint256 agentId,
        address[] calldata clientAddresses,
        string calldata tag1,
        string calldata tag2,
        bool includeRevoked
    )
        external
        view
        returns (
            address[] memory clients,
            uint64[] memory feedbackIndexes,
            int128[] memory values,
            uint8[] memory valueDecimals,
            string[] memory tag1s,
            string[] memory tag2s,
            bool[] memory revokedStatuses
        )
    {
        address[] memory scope = clientAddresses.length > 0 ? _toMemory(clientAddresses) : _clients[agentId];

        uint256 total;
        for (uint256 c = 0; c < scope.length; c++) {
            Feedback[] storage list = _feedback[agentId][scope[c]];
            for (uint256 i = 0; i < list.length; i++) {
                if (_include(list[i], tag1, tag2, includeRevoked)) total++;
            }
        }

        clients = new address[](total);
        feedbackIndexes = new uint64[](total);
        values = new int128[](total);
        valueDecimals = new uint8[](total);
        tag1s = new string[](total);
        tag2s = new string[](total);
        revokedStatuses = new bool[](total);

        uint256 k;
        for (uint256 c = 0; c < scope.length; c++) {
            Feedback[] storage list = _feedback[agentId][scope[c]];
            for (uint256 i = 0; i < list.length; i++) {
                Feedback storage fb = list[i];
                if (!_include(fb, tag1, tag2, includeRevoked)) continue;
                clients[k] = scope[c];
                feedbackIndexes[k] = uint64(i + 1);
                values[k] = fb.value;
                valueDecimals[k] = fb.valueDecimals;
                tag1s[k] = fb.tag1;
                tag2s[k] = fb.tag2;
                revokedStatuses[k] = fb.isRevoked;
                k++;
            }
        }
    }

    function getResponseCount(
        uint256 agentId,
        address clientAddress,
        uint64 feedbackIndex,
        address[] calldata responders
    ) external view returns (uint64 count) {
        address[] storage all = _responders[_responseKey(agentId, clientAddress, feedbackIndex)];
        if (responders.length == 0) return uint64(all.length);
        for (uint256 i = 0; i < all.length; i++) {
            for (uint256 j = 0; j < responders.length; j++) {
                if (all[i] == responders[j]) {
                    count++;
                    break;
                }
            }
        }
    }

    function getClients(uint256 agentId) external view returns (address[] memory) {
        return _clients[agentId];
    }

    function getLastIndex(uint256 agentId, address clientAddress) external view returns (uint64) {
        return uint64(_feedback[agentId][clientAddress].length);
    }

    // --------------------------------------------------------------------- //
    //                              Internals                                //
    // --------------------------------------------------------------------- //

    function _include(Feedback storage fb, string calldata tag1, string calldata tag2, bool includeRevoked)
        private
        view
        returns (bool)
    {
        if (fb.isRevoked && !includeRevoked) return false;
        return _tagMatch(tag1, fb.tag1) && _tagMatch(tag2, fb.tag2);
    }

    /// @dev An empty filter matches everything.
    function _tagMatch(string calldata filter, string storage actual) private pure returns (bool) {
        if (bytes(filter).length == 0) return true;
        return keccak256(bytes(filter)) == keccak256(bytes(actual));
    }

    function _toMemory(address[] calldata arr) private pure returns (address[] memory out) {
        out = new address[](arr.length);
        for (uint256 i = 0; i < arr.length; i++) out[i] = arr[i];
    }

    function _responseKey(uint256 agentId, address client, uint64 feedbackIndex)
        private
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(agentId, client, feedbackIndex));
    }
}
