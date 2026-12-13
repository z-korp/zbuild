import { FhevmType } from "@fhevm/hardhat-plugin";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { expect } from "chai";
import { ethers, fhevm } from "hardhat";

import { BlindBrewGrimoire__factory, MockRooms, MushySkins, MushySkins__factory } from "../types";

const SKIN_COUNT = 38;
const IMAGES = "https://example.test/models/skins/nft/";
const WON = 1n;
const LOST = 2n;

describe("MushySkins", function () {
  let host: HardhatEthersSigner;
  let player: HardhatEthersSigner;
  let other: HardhatEthersSigner;
  let rooms: MockRooms;
  let skins: MushySkins;

  before(async function () {
    if (!fhevm.isMock) {
      console.warn("This suite runs on the FHEVM mock only (npx hardhat test)");
      this.skip();
    }
    [host, player, other] = await ethers.getSigners();
  });

  async function deploy(skinCount = SKIN_COUNT, grimoire?: string): Promise<MushySkins> {
    const factory = (await ethers.getContractFactory("MushySkins")) as MushySkins__factory;
    return factory.deploy(grimoire ?? (await rooms.getAddress()), skinCount, [host.address], IMAGES);
  }

  beforeEach(async function () {
    rooms = (await (await ethers.getContractFactory("MockRooms")).deploy()) as unknown as MockRooms;
    await (await rooms.setRoom(WON, host.address, true)).wait();
    await (await rooms.setRoom(LOST, host.address, false)).wait();
    skins = await deploy();
  });

  /** mintSkin + relayer publicDecrypt + revealSkin, as the relay does it. */
  async function mintAndReveal(roomId: bigint, to: string) {
    await (await skins.mintSkin(roomId, to)).wait();
    const tokenId = await skins.minted();
    const { drawHandle } = await skins.skinInfo(tokenId);
    const dec = await fhevm.publicDecrypt([drawHandle]);
    await (await skins.connect(other).revealSkin(tokenId, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
    return { tokenId, skin: Number((await skins.skinInfo(tokenId)).skin) };
  }

  it("mints one token per winner of a won room, drawn and then revealed with a KMS proof", async function () {
    const tx = skins.mintSkin(WON, player.address);
    await expect(tx).to.emit(skins, "SkinDrawn");
    expect(await skins.ownerOf(1n)).to.eq(player.address);
    expect(await skins.winnersOf(WON)).to.eq(1);
    expect(await skins.rewarded(WON, player.address)).to.eq(true);

    const info = await skins.skinInfo(1n);
    expect(info.roomId).to.eq(WON);
    expect(info.drawnAmong).to.eq(SKIN_COUNT);
    expect(info.revealed).to.eq(false);
    await expect(tx).to.emit(skins, "SkinDrawn").withArgs(1n, WON, player.address, info.drawHandle);

    const clear = await fhevm.publicDecryptEuint(FhevmType.euint16, info.drawHandle);
    const dec = await fhevm.publicDecrypt([info.drawHandle]);
    await expect(skins.connect(other).revealSkin(1n, dec.abiEncodedClearValues, dec.decryptionProof))
      .to.emit(skins, "SkinRevealed")
      .withArgs(1n, clear);
    const revealed = await skins.skinInfo(1n);
    expect(revealed.revealed).to.eq(true);
    expect(revealed.skin).to.eq(clear);
    expect(await skins.ownedSkins(player.address)).to.eq(1n << clear);
  });

  it("draws every skin over many mints, always below skinCount, also for a count that is not a power of two", async function () {
    this.timeout(300_000);
    const signers = await ethers.getSigners();
    let room = 10n;
    /** `roomCount` won rooms of 8 winners each, drawn among `count` skins. */
    async function draws(count: number, roomCount: number) {
      skins = await deploy(count);
      const seen = new Set<number>();
      for (const end = room + BigInt(roomCount); room < end; room++) {
        await (await rooms.setRoom(room, host.address, true)).wait();
        for (const s of signers.slice(0, 8)) {
          const { skin } = await mintAndReveal(room, s.address);
          expect(skin).to.be.lessThan(count);
          seen.add(skin);
        }
      }
      return seen;
    }
    // randEuint16(bound) for a power of two, rem of a full draw otherwise: 24 draws see all 2 or 3
    // skins (a miss has odds under 1 in 5000)
    expect((await draws(2, 3)).size, "skins seen among 2").to.eq(2);
    expect((await draws(3, 3)).size, "skins seen among 3").to.eq(3);
    // The game's list: every draw below 38, and spread over it
    expect((await draws(SKIN_COUNT, 1)).size, `skins seen among ${SKIN_COUNT}`).to.be.greaterThan(4);
  });

  it("only a minter that hosts the won room mints, once per winner, at most MAX_WINNERS_PER_ROOM", async function () {
    await expect(skins.connect(player).mintSkin(WON, player.address)).to.be.revertedWithCustomError(skins, "NotMinter");
    // A minter that does not host the room (another relay) cannot mint its rewards either
    await (await skins.setMinter(player.address, true)).wait();
    await expect(skins.connect(player).mintSkin(WON, player.address)).to.be.revertedWithCustomError(
      skins,
      "NotRoomHost",
    );
    await expect(skins.mintSkin(LOST, player.address)).to.be.revertedWithCustomError(skins, "RoomNotWon");
    await expect(skins.mintSkin(99n, player.address)).to.be.revertedWithCustomError(skins, "NotRoomHost");
    await expect(skins.mintSkin(WON, ethers.ZeroAddress)).to.be.revertedWithCustomError(skins, "ERC721InvalidReceiver");
    expect(await skins.winnersOf(WON)).to.eq(0);
    expect(await skins.minted()).to.eq(0);
    await (await skins.mintSkin(WON, player.address)).wait();
    await expect(skins.mintSkin(WON, player.address)).to.be.revertedWithCustomError(skins, "AlreadyRewarded");

    const signers = await ethers.getSigners();
    const max = Number(await skins.MAX_WINNERS_PER_ROOM());
    for (const s of signers.slice(2, 1 + max)) await (await skins.mintSkin(WON, s.address)).wait();
    expect(await skins.winnersOf(WON)).to.eq(max);
    await expect(skins.mintSkin(WON, signers[max + 1].address)).to.be.revertedWithCustomError(skins, "RoomFull");
  });

  it("revealSkin rejects tampered cleartexts, a bad proof, an unknown token and a second reveal", async function () {
    await (await skins.mintSkin(WON, player.address)).wait();
    const { drawHandle } = await skins.skinInfo(1n);
    const dec = await fhevm.publicDecrypt([drawHandle]);
    const clear = Number(ethers.AbiCoder.defaultAbiCoder().decode(["uint16"], dec.abiEncodedClearValues)[0]);
    const forged = ethers.AbiCoder.defaultAbiCoder().encode(["uint16"], [(clear + 1) % SKIN_COUNT]);
    await expect(skins.revealSkin(1n, forged, dec.decryptionProof)).to.be.reverted;
    await expect(skins.revealSkin(1n, dec.abiEncodedClearValues, "0x")).to.be.reverted;
    await expect(skins.revealSkin(2n, dec.abiEncodedClearValues, dec.decryptionProof)).to.be.revertedWithCustomError(
      skins,
      "UnknownToken",
    );
    await expect(skins.skinInfo(2n)).to.be.revertedWithCustomError(skins, "UnknownToken");
    await (await skins.revealSkin(1n, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
    await expect(skins.revealSkin(1n, dec.abiEncodedClearValues, dec.decryptionProof)).to.be.revertedWithCustomError(
      skins,
      "AlreadyRevealed",
    );
  });

  it("ownedSkins follows transfers and skips unrevealed tokens", async function () {
    const a = await mintAndReveal(WON, player.address);
    await (await skins.mintSkin(WON, other.address)).wait(); // unrevealed
    expect(await skins.ownedSkins(other.address)).to.eq(0n);
    await (await skins.connect(player).transferFrom(player.address, other.address, a.tokenId)).wait();
    expect(await skins.ownedSkins(player.address)).to.eq(0n);
    expect(await skins.ownedSkins(other.address)).to.eq(1n << BigInt(a.skin));
  });

  it("tokenURI holds on-chain JSON metadata, unrevealed until revealSkin", async function () {
    await (await skins.mintSkin(WON, player.address)).wait();
    const json = async () =>
      JSON.parse(Buffer.from((await skins.tokenURI(1n)).split(",")[1], "base64").toString("utf8"));
    expect((await json()).name).to.eq("Mushy skin #1");
    expect((await json()).image).to.eq(`${IMAGES}unrevealed.webp`);
    expect((await json()).attributes).to.deep.eq([
      { trait_type: "skin", value: "unrevealed" },
      { trait_type: "room", value: "1" },
    ]);
    const { drawHandle } = await skins.skinInfo(1n);
    const dec = await fhevm.publicDecrypt([drawHandle]);
    await (await skins.revealSkin(1n, dec.abiEncodedClearValues, dec.decryptionProof)).wait();
    const { skin } = await skins.skinInfo(1n);
    expect((await json()).attributes[0]).to.deep.eq({ trait_type: "skin", value: String(skin) });
    expect((await json()).image).to.eq(`${IMAGES}${skin}.webp`);
    await expect(skins.tokenURI(9n)).to.be.revertedWithCustomError(skins, "ERC721NonexistentToken");
  });

  it("the owner allows and revokes minters (the constructor's list first); nobody else can", async function () {
    expect(await skins.minters(host.address)).to.eq(true);
    expect(await skins.minters(other.address)).to.eq(false);
    await expect(skins.connect(other).setMinter(other.address, true)).to.be.revertedWithCustomError(
      skins,
      "OwnableUnauthorizedAccount",
    );
    // The live relay hosts its own rooms with its own wallet: granted, it mints them
    await (await rooms.setRoom(77n, other.address, true)).wait();
    await expect(skins.setMinter(other.address, true)).to.emit(skins, "MinterSet").withArgs(other.address, true);
    await (await skins.connect(other).mintSkin(77n, player.address)).wait();
    expect(await skins.ownerOf(1n)).to.eq(player.address);
    await expect(skins.setMinter(other.address, false)).to.emit(skins, "MinterSet").withArgs(other.address, false);
    await expect(skins.connect(other).mintSkin(77n, other.address)).to.be.revertedWithCustomError(skins, "NotMinter");
    const factory = (await ethers.getContractFactory("MushySkins")) as MushySkins__factory;
    const two = await factory.deploy(await rooms.getAddress(), SKIN_COUNT, [host.address, other.address], IMAGES);
    expect([await two.minters(host.address), await two.minters(other.address)]).to.deep.eq([true, true]);
  });

  it("the owner grows the skin list, never shrinks it; nobody else changes it", async function () {
    await expect(deploy(0)).to.be.revertedWithCustomError(skins, "InvalidSkinCount");
    await expect(skins.connect(player).setSkinCount(9)).to.be.revertedWithCustomError(
      skins,
      "OwnableUnauthorizedAccount",
    );
    await expect(skins.setSkinCount(7)).to.be.revertedWithCustomError(skins, "InvalidSkinCount");
    await expect(skins.setSkinCount(40)).to.emit(skins, "SkinCountChanged").withArgs(40);
    expect(await skins.skinCount()).to.eq(40);
    await (await skins.mintSkin(WON, player.address)).wait();
    expect((await skins.skinInfo(1n)).drawnAmong).to.eq(40);
  });

  it("the owner moves the skin pictures; nobody else can", async function () {
    expect(await skins.imageBaseURI()).to.eq(IMAGES);
    await expect(skins.connect(player).setImageBaseURI("https://evil.test/")).to.be.revertedWithCustomError(
      skins,
      "OwnableUnauthorizedAccount",
    );
    await expect(skins.setImageBaseURI("ipfs://cid/")).to.emit(skins, "ImageBaseURIChanged").withArgs("ipfs://cid/");
    await (await skins.mintSkin(WON, player.address)).wait();
    const meta = JSON.parse(Buffer.from((await skins.tokenURI(1n)).split(",")[1], "base64").toString("utf8"));
    expect(meta.image).to.eq("ipfs://cid/unrevealed.webp");
  });

  it("supports the ERC-721 and enumerable interfaces", async function () {
    expect(await skins.supportsInterface("0x80ac58cd")).to.eq(true); // ERC721
    expect(await skins.supportsInterface("0x780e9d63")).to.eq(true); // ERC721Enumerable
    expect(await skins.supportsInterface("0xffffffff")).to.eq(false);
    expect(await skins.name()).to.eq("Blind Brew Mushy Skins");
    expect(await skins.symbol()).to.eq("MUSHY");
  });

  it("reads BlindBrewGrimoire's roomInfo: an active room is not won", async function () {
    const factory = (await ethers.getContractFactory("BlindBrewGrimoire")) as BlindBrewGrimoire__factory;
    const grimoire = await factory.deploy();
    skins = await deploy(SKIN_COUNT, await grimoire.getAddress());
    expect(await skins.GRIMOIRE()).to.eq(await grimoire.getAddress());
    await (await grimoire.createRoom()).wait();
    await expect(skins.mintSkin(1n, player.address)).to.be.revertedWithCustomError(skins, "RoomNotWon");
    await (await skins.setMinter(player.address, true)).wait();
    await expect(skins.connect(player).mintSkin(1n, player.address)).to.be.revertedWithCustomError(
      skins,
      "NotRoomHost",
    );
  });
});
