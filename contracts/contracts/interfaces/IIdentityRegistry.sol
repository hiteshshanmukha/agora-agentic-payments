// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev Minimal view surface the Reputation and Validation registries need from
///      the ERC-8004 Identity Registry to authorize callers and resolve agents.
interface IIdentityRegistry {
    function ownerOf(uint256 agentId) external view returns (address);

    function getApproved(uint256 agentId) external view returns (address);

    function isApprovedForAll(address owner, address operator) external view returns (bool);

    function getAgentWallet(uint256 agentId) external view returns (address);
}
