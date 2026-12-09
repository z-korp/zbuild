import { expect } from "chai";
import { artifacts } from "hardhat";

import committed from "../abi/BlindBrewGrimoire.json";
import * as iface from "../src/blindBrewGrimoire";
import { loadGame, unpack } from "./helpers/game";

describe("published interface", function () {
  it("abi/BlindBrewGrimoire.json matches the compiled contract (npx hardhat run scripts/export-abi.ts)", async function () {
    const { abi } = await artifacts.readArtifact("BlindBrewGrimoire");
    expect(committed).to.deep.eq(abi);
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
    expect(iface.lockValues(game.STONE_LOCKS as never)).to.deep.eq([0, 1, 2]);
    expect(iface.revealedTable(rows, [0, 1, 2]).locks).to.deep.eq(
      game.STONE_SPOTS.map(({ id }) => ({ spot: id, goal: game.STONE_LOCKS[id] })),
    );
    expect(game.effectOf(iface.toGameSums({ size: 0, gravity: 0, speed: 0, backfire: true })).backfire).to.eq(true);
    expect(() => iface.ingredientIndexes(["bluecap", "nope"])).to.throw();
  });
});
