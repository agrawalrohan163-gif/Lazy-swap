import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.connect();

const DEFAULT_TTL = 1800;
const toSwapId = (seed: string) => ethers.keccak256(ethers.toUtf8Bytes(seed));

describe("EscrowVault", function () {
  async function deployFixture() {
    const [owner, depositor, feeRecipient, recipient] = await ethers.getSigners();

    const vault = await ethers.deployContract("EscrowVault", [10, feeRecipient.address]);
    const token = await ethers.deployContract("TestToken", []);

    return { owner, depositor, feeRecipient, recipient, vault, token };
  }

  it("deposits native token", async function () {
    const { depositor, vault } = await deployFixture();
    const swapId = toSwapId("native-deposit");
    const amount = ethers.parseEther("1");

    const tx = await vault.connect(depositor).depositNative(swapId, DEFAULT_TTL, { value: amount });
    await expect(tx).to.emit(vault, "Deposited");

    const receipt = await tx.wait();
    const block = await ethers.provider.getBlock(receipt!.blockNumber);
    const swap = await vault.swaps(swapId);

    expect(swap.swapId).to.equal(swapId);
    expect(swap.depositor).to.equal(depositor.address);
    expect(swap.token).to.equal(ethers.ZeroAddress);
    expect(swap.amount).to.equal(amount);
    expect(swap.expiresAt).to.equal(BigInt((block?.timestamp ?? 0) + DEFAULT_TTL));
    expect(swap.settled).to.equal(false);
  });

  it("deposits ERC20 token", async function () {
    const { depositor, vault, token } = await deployFixture();
    const swapId = toSwapId("erc20-deposit");
    const amount = ethers.parseEther("100");

    await token.mint(depositor.address, amount);
    await token.connect(depositor).approve(await vault.getAddress(), amount);

    await expect(vault.connect(depositor).depositERC20(swapId, await token.getAddress(), amount, DEFAULT_TTL)).to.emit(
      vault,
      "Deposited"
    );

    const swap = await vault.swaps(swapId);
    expect(swap.swapId).to.equal(swapId);
    expect(swap.depositor).to.equal(depositor.address);
    expect(swap.token).to.equal(await token.getAddress());
    expect(swap.amount).to.equal(amount);
    expect(await token.balanceOf(await vault.getAddress())).to.equal(amount);
  });

  it("executes and transfers ERC20 with fee split", async function () {
    const { owner, depositor, feeRecipient, recipient, vault, token } = await deployFixture();
    const swapId = toSwapId("erc20-execute");
    const amount = ethers.parseEther("50");

    await token.mint(depositor.address, amount);
    await token.connect(depositor).approve(await vault.getAddress(), amount);
    await vault.connect(depositor).depositERC20(swapId, await token.getAddress(), amount, DEFAULT_TTL);

    const fee = (amount * 10n) / 10000n;
    const net = amount - fee;

    await expect(vault.connect(owner).execute(swapId, recipient.address)).to.emit(vault, "Executed");

    const swap = await vault.swaps(swapId);
    expect(swap.settled).to.equal(true);
    expect(await token.balanceOf(feeRecipient.address)).to.equal(fee);
    expect(await token.balanceOf(recipient.address)).to.equal(net);
  });

  it("refunds by owner before expiry", async function () {
    const { owner, depositor, vault } = await deployFixture();
    const swapId = toSwapId("owner-refund");
    const amount = ethers.parseEther("0.75");

    await vault.connect(depositor).depositNative(swapId, DEFAULT_TTL, { value: amount });
    const depositorBefore = await ethers.provider.getBalance(depositor.address);
    const vaultBefore = await ethers.provider.getBalance(await vault.getAddress());

    await vault.connect(owner).refund(swapId);

    const depositorAfter = await ethers.provider.getBalance(depositor.address);
    const vaultAfter = await ethers.provider.getBalance(await vault.getAddress());

    expect(depositorAfter - depositorBefore).to.equal(amount);
    expect(vaultBefore - vaultAfter).to.equal(amount);

    const swap = await vault.swaps(swapId);
    expect(swap.settled).to.equal(true);
  });

  it("allows expired refund by non-owner", async function () {
    const { depositor, recipient, vault } = await deployFixture();
    const swapId = toSwapId("expired-refund");
    const amount = ethers.parseEther("0.25");

    await vault.connect(depositor).depositNative(swapId, 1, { value: amount });
    await ethers.provider.send("evm_increaseTime", [2]);
    await ethers.provider.send("evm_mine", []);
    const depositorBefore = await ethers.provider.getBalance(depositor.address);
    const vaultBefore = await ethers.provider.getBalance(await vault.getAddress());

    await vault.connect(recipient).refund(swapId);

    const depositorAfter = await ethers.provider.getBalance(depositor.address);
    const vaultAfter = await ethers.provider.getBalance(await vault.getAddress());

    expect(depositorAfter - depositorBefore).to.equal(amount);
    expect(vaultBefore - vaultAfter).to.equal(amount);
  });

  it("reverts on double settle", async function () {
    const { owner, depositor, recipient, vault, token } = await deployFixture();
    const swapId = toSwapId("double-settle");
    const amount = ethers.parseEther("10");

    await token.mint(depositor.address, amount);
    await token.connect(depositor).approve(await vault.getAddress(), amount);
    await vault.connect(depositor).depositERC20(swapId, await token.getAddress(), amount, DEFAULT_TTL);
    await vault.connect(owner).execute(swapId, recipient.address);

    await expect(vault.connect(owner).execute(swapId, recipient.address)).to.be.revertedWith("Already settled");
  });
});
