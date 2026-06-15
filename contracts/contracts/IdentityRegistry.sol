// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title ERC-8004 Identity Registry
/// @notice An ERC-721 (URIStorage) registry that gives every agent a portable,
///         transferable on-chain identity resolving to an agent registration file.
///         Implements the ERC-8004 metadata + verified `agentWallet` mechanism.
contract IdentityRegistry is ERC721URIStorage, EIP712 {
    struct MetadataEntry {
        string metadataKey;
        bytes metadataValue;
    }

    bytes32 private constant AGENT_WALLET_KEYHASH = keccak256(bytes("agentWallet"));
    bytes32 private constant SET_WALLET_TYPEHASH =
        keccak256("SetAgentWallet(uint256 agentId,address newWallet,uint256 deadline)");

    uint256 private _nextAgentId = 1;

    /// @dev agentId => verified payment wallet (reserved `agentWallet` metadata key).
    mapping(uint256 => address) private _agentWallet;
    /// @dev agentId => keccak(key) => value, for non-reserved metadata.
    mapping(uint256 => mapping(bytes32 => bytes)) private _metadata;

    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
    event MetadataSet(
        uint256 indexed agentId,
        string indexed indexedMetadataKey,
        string metadataKey,
        bytes metadataValue
    );
    event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);

    constructor()
        ERC721("Agora Trustless Agent", "AGENT")
        EIP712("Agora Identity Registry", "1")
    {}

    modifier onlyAgentManager(uint256 agentId) {
        address owner = ownerOf(agentId);
        require(_isAuthorized(owner, msg.sender, agentId), "Identity: not owner or operator");
        _;
    }

    // --------------------------------------------------------------------- //
    //                              Registration                             //
    // --------------------------------------------------------------------- //

    function register() external returns (uint256) {
        MetadataEntry[] memory none;
        return _register(msg.sender, "", none);
    }

    function register(string calldata agentURI) external returns (uint256) {
        MetadataEntry[] memory none;
        return _register(msg.sender, agentURI, none);
    }

    function register(string calldata agentURI, MetadataEntry[] calldata metadata)
        external
        returns (uint256)
    {
        return _register(msg.sender, agentURI, metadata);
    }

    function _register(
        address owner,
        string memory agentURI,
        MetadataEntry[] memory metadata
    ) internal returns (uint256 agentId) {
        agentId = _nextAgentId++;
        _mint(owner, agentId);

        if (bytes(agentURI).length > 0) {
            _setTokenURI(agentId, agentURI);
        }

        // Reserved `agentWallet` defaults to the owner address.
        _agentWallet[agentId] = owner;
        emit MetadataSet(agentId, "agentWallet", "agentWallet", abi.encode(owner));

        for (uint256 i = 0; i < metadata.length; i++) {
            require(
                keccak256(bytes(metadata[i].metadataKey)) != AGENT_WALLET_KEYHASH,
                "Identity: agentWallet is reserved"
            );
            _metadata[agentId][keccak256(bytes(metadata[i].metadataKey))] = metadata[i].metadataValue;
            emit MetadataSet(agentId, metadata[i].metadataKey, metadata[i].metadataKey, metadata[i].metadataValue);
        }

        emit Registered(agentId, agentURI, owner);
    }

    // --------------------------------------------------------------------- //
    //                              Agent URI                                //
    // --------------------------------------------------------------------- //

    function setAgentURI(uint256 agentId, string calldata newURI) external onlyAgentManager(agentId) {
        _setTokenURI(agentId, newURI);
        emit URIUpdated(agentId, newURI, msg.sender);
    }

    // --------------------------------------------------------------------- //
    //                              Metadata                                 //
    // --------------------------------------------------------------------- //

    function setMetadata(uint256 agentId, string calldata metadataKey, bytes calldata metadataValue)
        external
        onlyAgentManager(agentId)
    {
        require(keccak256(bytes(metadataKey)) != AGENT_WALLET_KEYHASH, "Identity: agentWallet is reserved");
        _metadata[agentId][keccak256(bytes(metadataKey))] = metadataValue;
        emit MetadataSet(agentId, metadataKey, metadataKey, metadataValue);
    }

    function getMetadata(uint256 agentId, string calldata metadataKey)
        external
        view
        returns (bytes memory)
    {
        if (keccak256(bytes(metadataKey)) == AGENT_WALLET_KEYHASH) {
            return abi.encode(_agentWallet[agentId]);
        }
        return _metadata[agentId][keccak256(bytes(metadataKey))];
    }

    // --------------------------------------------------------------------- //
    //                          Verified agent wallet                        //
    // --------------------------------------------------------------------- //

    /// @notice Set the agent's payment wallet. The new wallet must prove control via
    ///         an EIP-712 signature (EOA) or ERC-1271 (smart wallet).
    function setAgentWallet(
        uint256 agentId,
        address newWallet,
        uint256 deadline,
        bytes calldata signature
    ) external onlyAgentManager(agentId) {
        require(block.timestamp <= deadline, "Identity: signature expired");
        bytes32 structHash = keccak256(abi.encode(SET_WALLET_TYPEHASH, agentId, newWallet, deadline));
        require(
            SignatureChecker.isValidSignatureNow(newWallet, _hashTypedDataV4(structHash), signature),
            "Identity: invalid wallet signature"
        );
        _agentWallet[agentId] = newWallet;
        emit MetadataSet(agentId, "agentWallet", "agentWallet", abi.encode(newWallet));
    }

    function getAgentWallet(uint256 agentId) external view returns (address) {
        return _agentWallet[agentId];
    }

    function unsetAgentWallet(uint256 agentId) external onlyAgentManager(agentId) {
        _agentWallet[agentId] = address(0);
        emit MetadataSet(agentId, "agentWallet", "agentWallet", abi.encode(address(0)));
    }

    /// @notice Total number of agents registered (max agentId).
    function totalAgents() external view returns (uint256) {
        return _nextAgentId - 1;
    }

    // --------------------------------------------------------------------- //
    //                          Transfer hook                                //
    // --------------------------------------------------------------------- //

    /// @dev On a real transfer, clear the verified wallet — the new owner must re-verify.
    function _update(address to, uint256 tokenId, address auth)
        internal
        override
        returns (address from)
    {
        from = super._update(to, tokenId, auth);
        if (from != address(0) && from != to) {
            _agentWallet[tokenId] = address(0);
            emit MetadataSet(tokenId, "agentWallet", "agentWallet", abi.encode(address(0)));
        }
    }
}
