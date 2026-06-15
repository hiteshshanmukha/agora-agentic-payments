// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IIdentityRegistry} from "./interfaces/IIdentityRegistry.sol";

/// @title ERC-8004 Validation Registry
/// @notice Lets an agent request independent validation of delivered work and lets a
///         designated validator post a 0-100 response on-chain. In Agora, the orchestrator
///         requests validation of a specialist's output before releasing final feedback.
contract ValidationRegistry {
    struct Validation {
        address validatorAddress;
        uint256 agentId;
        uint8 response;
        bytes32 responseHash;
        string tag;
        uint256 lastUpdate;
        bool requested;
        bool responded;
    }

    IIdentityRegistry private immutable _identityRegistry;

    mapping(bytes32 => Validation) private _validations; // requestHash => validation
    mapping(uint256 => bytes32[]) private _agentValidations;
    mapping(address => bytes32[]) private _validatorRequests;

    event ValidationRequest(
        address indexed validatorAddress,
        uint256 indexed agentId,
        string requestURI,
        bytes32 indexed requestHash
    );
    event ValidationResponse(
        address indexed validatorAddress,
        uint256 indexed agentId,
        bytes32 indexed requestHash,
        uint8 response,
        string responseURI,
        bytes32 responseHash,
        string tag
    );

    constructor(address identityRegistry_) {
        _identityRegistry = IIdentityRegistry(identityRegistry_);
    }

    function getIdentityRegistry() external view returns (address) {
        return address(_identityRegistry);
    }

    function validationRequest(
        address validatorAddress,
        uint256 agentId,
        string calldata requestURI,
        bytes32 requestHash
    ) external {
        address owner = _identityRegistry.ownerOf(agentId);
        require(
            msg.sender == owner ||
                _identityRegistry.getApproved(agentId) == msg.sender ||
                _identityRegistry.isApprovedForAll(owner, msg.sender),
            "Validation: not owner or operator"
        );
        require(validatorAddress != address(0), "Validation: zero validator");
        require(requestHash != bytes32(0), "Validation: zero requestHash");
        require(!_validations[requestHash].requested, "Validation: request exists");

        _validations[requestHash] = Validation({
            validatorAddress: validatorAddress,
            agentId: agentId,
            response: 0,
            responseHash: bytes32(0),
            tag: "",
            lastUpdate: 0,
            requested: true,
            responded: false
        });
        _agentValidations[agentId].push(requestHash);
        _validatorRequests[validatorAddress].push(requestHash);

        emit ValidationRequest(validatorAddress, agentId, requestURI, requestHash);
    }

    function validationResponse(
        bytes32 requestHash,
        uint8 response,
        string calldata responseURI,
        bytes32 responseHash,
        string calldata tag
    ) external {
        Validation storage v = _validations[requestHash];
        require(v.requested, "Validation: unknown request");
        require(msg.sender == v.validatorAddress, "Validation: not the validator");
        require(response <= 100, "Validation: response > 100");

        v.response = response;
        v.responseHash = responseHash;
        v.tag = tag;
        v.lastUpdate = block.timestamp;
        v.responded = true;

        emit ValidationResponse(v.validatorAddress, v.agentId, requestHash, response, responseURI, responseHash, tag);
    }

    // --------------------------------------------------------------------- //
    //                            Read functions                             //
    // --------------------------------------------------------------------- //

    function getValidationStatus(bytes32 requestHash)
        external
        view
        returns (
            address validatorAddress,
            uint256 agentId,
            uint8 response,
            bytes32 responseHash,
            string memory tag,
            uint256 lastUpdate
        )
    {
        Validation storage v = _validations[requestHash];
        return (v.validatorAddress, v.agentId, v.response, v.responseHash, v.tag, v.lastUpdate);
    }

    function getSummary(uint256 agentId, address[] calldata validatorAddresses, string calldata tag)
        external
        view
        returns (uint64 count, uint8 averageResponse)
    {
        bytes32[] storage hashes = _agentValidations[agentId];
        uint256 sum;
        uint64 n;
        for (uint256 i = 0; i < hashes.length; i++) {
            Validation storage v = _validations[hashes[i]];
            if (!v.responded) continue;
            if (validatorAddresses.length > 0 && !_inSet(v.validatorAddress, validatorAddresses)) continue;
            if (bytes(tag).length > 0 && keccak256(bytes(tag)) != keccak256(bytes(v.tag))) continue;
            sum += v.response;
            n++;
        }
        if (n == 0) return (0, 0);
        return (n, uint8(sum / n));
    }

    function getAgentValidations(uint256 agentId) external view returns (bytes32[] memory) {
        return _agentValidations[agentId];
    }

    function getValidatorRequests(address validatorAddress) external view returns (bytes32[] memory) {
        return _validatorRequests[validatorAddress];
    }

    function _inSet(address needle, address[] calldata set) private pure returns (bool) {
        for (uint256 i = 0; i < set.length; i++) {
            if (set[i] == needle) return true;
        }
        return false;
    }
}
