import { expect } from "chai";
import { ethers } from "hardhat";

// EIP-712 helpers mirroring exactly what the x402 client / facilitator will do.
const ZERO = "0x0000000000000000000000000000000000000000";

async function chainId(): Promise<number> {
  return Number((await ethers.provider.getNetwork()).chainId);
}

describe("MockUSDC — EIP-3009 (x402 settlement path)", () => {
  it("settles a transferWithAuthorization signed off-chain by the buyer", async () => {
    const [owner, buyer, seller, facilitator] = await ethers.getSigners();
    const USDC = await ethers.getContractFactory("MockUSDC");
    const usdc = await USDC.deploy(owner.address);
    await usdc.waitForDeployment();
    const usdcAddr = await usdc.getAddress();

    // Fund the buyer.
    await (await usdc.mint(buyer.address, 100_000_000n)).wait(); // 100 USDC (6 decimals)

    const value = 1_000_000n; // 1 USDC
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const validAfter = 0;
    const validBefore = Math.floor(Date.now() / 1000) + 3600;

    const domain = {
      name: "USD Coin",
      version: "2",
      chainId: await chainId(),
      verifyingContract: usdcAddr,
    };
    const types = {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    };
    const message = { from: buyer.address, to: seller.address, value, validAfter, validBefore, nonce };
    const signature = await buyer.signTypedData(domain, types, message);

    // The facilitator (a third party) submits the signed authorization.
    await expect(
      usdc
        .connect(facilitator)
        .getFunction(
          "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)"
        )(buyer.address, seller.address, value, validAfter, validBefore, nonce, signature)
    )
      .to.emit(usdc, "AuthorizationUsed")
      .withArgs(buyer.address, nonce);

    expect(await usdc.balanceOf(seller.address)).to.equal(value);
    expect(await usdc.balanceOf(buyer.address)).to.equal(100_000_000n - value);
    expect(await usdc.authorizationState(buyer.address, nonce)).to.equal(true);
  });

  it("rejects a replayed authorization", async () => {
    const [owner, buyer, seller, facilitator] = await ethers.getSigners();
    const usdc = await (await ethers.getContractFactory("MockUSDC")).deploy(owner.address);
    await usdc.mint(buyer.address, 10_000_000n);

    const value = 1_000_000n;
    const nonce = ethers.hexlify(ethers.randomBytes(32));
    const validBefore = Math.floor(Date.now() / 1000) + 3600;
    const domain = { name: "USD Coin", version: "2", chainId: await chainId(), verifyingContract: await usdc.getAddress() };
    const types = {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    };
    const message = { from: buyer.address, to: seller.address, value, validAfter: 0, validBefore, nonce };
    const sig = await buyer.signTypedData(domain, types, message);
    const fn = usdc
      .connect(facilitator)
      .getFunction("transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)");

    await fn(buyer.address, seller.address, value, 0, validBefore, nonce, sig);
    await expect(fn(buyer.address, seller.address, value, 0, validBefore, nonce, sig)).to.be.revertedWith(
      "EIP3009: authorization used"
    );
  });
});

describe("IdentityRegistry — ERC-8004 identity", () => {
  it("registers an agent with agentWallet defaulting to the owner", async () => {
    const [owner, agentOwner] = await ethers.getSigners();
    const identity = await (await ethers.getContractFactory("IdentityRegistry")).deploy();

    await expect(identity.connect(agentOwner).getFunction("register(string)")("ipfs://card1"))
      .to.emit(identity, "Registered")
      .withArgs(1, "ipfs://card1", agentOwner.address);

    expect(await identity.ownerOf(1)).to.equal(agentOwner.address);
    expect(await identity.getAgentWallet(1)).to.equal(agentOwner.address);
    expect(await identity.tokenURI(1)).to.equal("ipfs://card1");
    expect(await identity.totalAgents()).to.equal(1);
  });

  it("lets the agent set a verified payment wallet via EIP-712", async () => {
    const [owner, agentOwner, newWallet] = await ethers.getSigners();
    const identity = await (await ethers.getContractFactory("IdentityRegistry")).deploy();
    await identity.connect(agentOwner).getFunction("register(string)")("ipfs://card");

    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const domain = {
      name: "Agora Identity Registry",
      version: "1",
      chainId: await chainId(),
      verifyingContract: await identity.getAddress(),
    };
    const types = {
      SetAgentWallet: [
        { name: "agentId", type: "uint256" },
        { name: "newWallet", type: "address" },
        { name: "deadline", type: "uint256" },
      ],
    };
    const sig = await newWallet.signTypedData(domain, types, { agentId: 1, newWallet: newWallet.address, deadline });

    await identity.connect(agentOwner).setAgentWallet(1, newWallet.address, deadline, sig);
    expect(await identity.getAgentWallet(1)).to.equal(newWallet.address);
  });
});

describe("ReputationRegistry — ranking by on-chain reputation", () => {
  it("aggregates feedback and ranks agents (normalized to 18 decimals)", async () => {
    const [owner, ownerA, ownerB, client1, client2] = await ethers.getSigners();
    const identity = await (await ethers.getContractFactory("IdentityRegistry")).deploy();
    await identity.connect(ownerA).getFunction("register(string)")("ipfs://A"); // agent 1
    await identity.connect(ownerB).getFunction("register(string)")("ipfs://B"); // agent 2

    const reputation = await (await ethers.getContractFactory("ReputationRegistry")).deploy(
      await identity.getAddress()
    );

    // Agent 1 gets high scores, agent 2 gets low scores (quality rating 0-100, decimals 0).
    await reputation.connect(client1).giveFeedback(1, 90, 0, "quality", "", "", "", ethers.ZeroHash);
    await reputation.connect(client2).giveFeedback(1, 80, 0, "quality", "", "", "", ethers.ZeroHash);
    await reputation.connect(client1).giveFeedback(2, 40, 0, "quality", "", "", "", ethers.ZeroHash);

    const clients = [client1.address, client2.address];
    const s1 = await reputation.getSummary(1, clients, "quality", "");
    const s2 = await reputation.getSummary(2, clients, "quality", "");

    expect(s1.count).to.equal(2);
    expect(s2.count).to.equal(1);
    // 85 averaged, normalized to 18 decimals
    expect(s1.summaryValue).to.equal(85n * 10n ** 18n);
    expect(s2.summaryValue).to.equal(40n * 10n ** 18n);
    expect(s1.summaryValue > s2.summaryValue).to.equal(true); // agent 1 ranks higher
  });

  it("forbids the agent owner from rating their own agent", async () => {
    const [owner, ownerA] = await ethers.getSigners();
    const identity = await (await ethers.getContractFactory("IdentityRegistry")).deploy();
    await identity.connect(ownerA).getFunction("register(string)")("ipfs://A");
    const reputation = await (await ethers.getContractFactory("ReputationRegistry")).deploy(
      await identity.getAddress()
    );
    await expect(
      reputation.connect(ownerA).giveFeedback(1, 100, 0, "quality", "", "", "", ethers.ZeroHash)
    ).to.be.revertedWith("Reputation: owner cannot self-rate");
  });
});

describe("ValidationRegistry — independent work validation", () => {
  it("records a validation request and a validator response", async () => {
    const [owner, agentOwner, validator] = await ethers.getSigners();
    const identity = await (await ethers.getContractFactory("IdentityRegistry")).deploy();
    await identity.connect(agentOwner).getFunction("register(string)")("ipfs://A");
    const validation = await (await ethers.getContractFactory("ValidationRegistry")).deploy(
      await identity.getAddress()
    );

    const requestHash = ethers.keccak256(ethers.toUtf8Bytes("job-1"));
    await expect(
      validation.connect(agentOwner).validationRequest(validator.address, 1, "ipfs://req", requestHash)
    )
      .to.emit(validation, "ValidationRequest")
      .withArgs(validator.address, 1, "ipfs://req", requestHash);

    await expect(
      validation.connect(validator).validationResponse(requestHash, 100, "ipfs://resp", ethers.ZeroHash, "passed")
    )
      .to.emit(validation, "ValidationResponse")
      .withArgs(validator.address, 1, requestHash, 100, "ipfs://resp", ethers.ZeroHash, "passed");

    const summary = await validation.getSummary(1, [], "");
    expect(summary.count).to.equal(1);
    expect(summary.averageResponse).to.equal(100);
  });
});
