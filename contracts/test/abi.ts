import { expect } from "chai";
import { artifacts } from "hardhat";

import committed from "../abi/BlindBrewGrimoire.json";
import committedSkins from "../abi/MushySkins.json";
import * as iface from "../src/blindBrewGrimoire";
import { loadGame, unpack } from "./helpers/game";

describe("published interface", function () {
  it("abi/BlindBrewGrimoire.json matches the compiled contract (npx hardhat run scripts/export-abi.ts)", async function () {
    const { abi } = await artifacts.readArtifact("BlindBrewGrimoire");
    expect(committed).to.deep.eq(abi);
  });

  it("abi/MushySkins.json matches the compiled contract (npx hardhat run scripts/export-abi.ts)", async function () {
    const { abi } = await artifacts.readArtifact("MushySkins");
    expect(committedSkins).to.deep.eq(abi);
  });

  it("src/blindBrewGrimoire.ts indexes and rules match the game", async function () {
    const game = await loadGame();
    expect(iface.INGREDIENTS).to.deep.eq(game.INGREDIENTS.map((i) => i.id));
    expect(iface.GOALS).to.deep.eq(game.POTION_GOALS.map((g) => g.id));
    expect(iface.STONES).to.deep.eq(game.STONE_SPOTS.map((s) => s.id));
    expect(iface.PROPERTIES).to.deep.eq(game.PROPERTIES);
    expect([iface.MIN_INGREDIENTS, iface.MAX_INGREDIENTS, iface.RANGE, iface.UNSTABLE_AT]).to.deep.eq([
      game.MIN_INGREDIENTS,
      game.MAX_INGREDIENTS,
      game.RANGE,
      game.UNSTABLE_AT,
    ]);
    const rows = game.profileSets()[0];
    expect(rows.map((r) => iface.unpackProfile(r))).to.deep.eq(rows.map((r) => unpack(game, r)));
    // The public stone rule is the game's: STONE_GOALS spells shared/grimoire.js STONE_RULE
    expect(iface.stoneRule()).to.deep.eq(game.STONE_SPOTS.map(({ id }) => ({ spot: id, goal: game.STONE_RULE[id] })));
    expect(iface.revealedTable(rows).table.map(({ id, ...p }) => [id, p])).to.deep.eq(
      rows.map((r, i) => [iface.INGREDIENTS[i], unpack(game, r)]),
    );
    expect(iface.decodeEffect(game.pack({ size: 1, gravity: -2, speed: 0, instability: 0 }) & 0x7fff, 1)).to.deep.eq({
      size: 1,
      gravity: -2,
      speed: 0,
      backfire: false,
    });
    expect(iface.decodeEffect(1 << 15, 2).backfire).to.eq(true);
    expect(game.effectOf(iface.toGameSums({ size: 0, gravity: 0, speed: 0, backfire: true })).backfire).to.eq(true);
    expect(() => iface.ingredientIndexes(["bluecap", "nope"])).to.throw();
    // A clue field holds value + RANGE; its subject uses the catalogue and property orders
    expect(iface.decodeClue(2n, 0n, 0n)).to.deep.eq({ ingredient: "marshfrog", property: "size", value: -game.RANGE });
    expect(iface.decodeClue(7, 3, 6)).to.deep.eq({ ingredient: "pumpkin", property: "instability", value: 3 });
    for (const bad of [
      [8, 0, 3],
      [0, 4, 3],
      [0, 0, 7],
    ])
      expect(() => iface.decodeClue(bad[0], bad[1], bad[2])).to.throw("clue out of range");
    expect(iface.MAX_CLUES).to.eq(game.MAX_CLUES);
  });
});
