// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint8, euint16, euint32, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Blind Brew sealed grimoire
/// @notice On-chain, encrypted version of the game server's secret grimoire (server/grimoire.js).
///
/// Per room, two secrets live here as FHE ciphertexts and nowhere else in clear:
///   - the ingredient table: 8 ingredients x 4 hidden properties (size, gravity, speed,
///     instability), each in [-3, 3]. Drawn on-chain from encrypted randomness: an encrypted
///     choice among 4 public fair profile sets, then an encrypted Fisher-Yates shuffle of which
///     ingredient gets which profile. Nobody, the game server included, can decrypt it before
///     the end-of-round reveal.
///   - the stone locks: which potion goal (leap / giant / tiny) opens which portal stone,
///     encrypted by the host as FHE inputs.
///
/// During play the contract only ever releases, through Zama's public decryption (KMS-signed,
/// checked with FHE.checkSignatures):
///   - drink: the effect of one drunk potion (its property sums, or "backfire"), never the
///     ingredients' values, and never the instability sum;
///   - askStone: a single yes/no, "does this drunk potion's effect open that stone?".
/// At the end, revealGrimoire publishes the whole table and the locks, so anyone can check
/// every effect and answer given during the round against them.
///
/// Encoding: each ingredient is one euint32 packing its 4 properties, 5 bits each, stored as
/// value + 3 (so >= 0): bits 0-4 size, 5-9 gravity, 10-14 speed, 15-19 instability. Brewing is
/// then a plain FHE.add of 2-3 packed values (a field holds at most 3 * 6 = 18 < 32, no carry).
/// The public rules mirror server/grimoire.js: MIN_INGREDIENTS = 2, MAX_INGREDIENTS = 3,
/// UNSTABLE_AT = 3, and the goals of shared/level.js POTION_GOALS through shared/physics.js reach().
contract BlindBrewGrimoire is ZamaEthereumConfig {
    // ---------------------------------------------------------------- public rules

    uint8 public constant INGREDIENT_COUNT = 8;
    uint8 public constant STONE_COUNT = 3;
    uint8 public constant GOAL_COUNT = 3;
    uint8 public constant MIN_INGREDIENTS = 2;
    uint8 public constant MAX_INGREDIENTS = 3;
    int8 public constant RANGE = 3;
    int8 public constant UNSTABLE_AT = 3;
    /// After this delay anyone, not only the host, may trigger the end-of-round reveal.
    uint64 public constant REVEAL_TIMEOUT = 1 days;

    /// Goal indexes (shared/level.js POTION_GOALS order) and stone indexes (STONE_SPOTS order).
    uint8 public constant GOAL_LEAP = 0;
    uint8 public constant GOAL_GIANT = 1;
    uint8 public constant GOAL_TINY = 2;

    uint32 private constant FIELD_BITS = 5;
    uint32 private constant FIELD_MASK = 31;
    uint32 private constant SUMS_MASK = (uint32(1) << 15) - 1; // size, gravity, speed
    uint32 private constant INSTABILITY_SHIFT = 15;
    uint32 private constant INSTABILITY_MASK = FIELD_MASK << INSTABILITY_SHIFT;
    uint32 public constant BACKFIRE_BIT = uint32(1) << 15;
    uint8 private constant PROFILE_SET_COUNT = 4;

    // ---------------------------------------------------------------- state

    enum RoomState {
        None,
        Active,
        Revealing,
        Revealed
    }
    enum PotionState {
        None,
        Brewed,
        Drinking,
        Drunk,
        Discarded
    }
    enum QuestionState {
        None,
        Pending,
        Answered
    }

    /// Plaintext effect of a drunk potion: property sums, or backfire (sums then 0).
    struct Effect {
        int8 size;
        int8 gravity;
        int8 speed;
        bool backfire;
    }

    struct Potion {
        PotionState state;
        uint8 ingredientCount;
        euint32 sums; // packed property sums, offset by 3 per ingredient
        euint32 effect; // what drink() releases: masked sums, or BACKFIRE_BIT
        Effect revealed;
    }

    struct Question {
        ebool answer;
        QuestionState state;
        uint8 stone;
        uint32 potionId;
        bool opens;
    }

    struct Room {
        address host;
        uint64 createdAt;
        RoomState state;
        uint32 potionCount;
        uint32 questionCount;
        euint32[8] table;
        euint8[3] locks;
        uint32[8] revealedTable;
        uint8[3] revealedLocks;
    }

    uint256 public roomCount;
    mapping(uint256 roomId => Room room) private _rooms;
    mapping(uint256 roomId => mapping(uint256 potionId => Potion potion)) private _potions;
    mapping(uint256 roomId => mapping(uint256 questionId => Question question)) private _questions;

    // ---------------------------------------------------------------- events

    event RoomCreated(uint256 indexed roomId, address indexed host, bytes32[8] tableHandles, bytes32[3] lockHandles);
    event PotionBrewed(uint256 indexed roomId, uint256 indexed potionId, uint8[] ingredientIds, bytes32 sumsHandle);
    event PotionDiscarded(uint256 indexed roomId, uint256 indexed potionId);
    event DrinkRequested(uint256 indexed roomId, uint256 indexed potionId, bytes32 effectHandle);
    event PotionDrunk(
        uint256 indexed roomId,
        uint256 indexed potionId,
        int8 size,
        int8 gravity,
        int8 speed,
        bool backfire
    );
    event StoneAsked(
        uint256 indexed roomId,
        uint256 indexed questionId,
        uint256 indexed potionId,
        uint8 stone,
        bytes32 answerHandle
    );
    event StoneAnswered(
        uint256 indexed roomId,
        uint256 indexed questionId,
        uint256 indexed potionId,
        uint8 stone,
        bool opens
    );
    event RevealRequested(uint256 indexed roomId, bytes32[11] handles);
    event GrimoireRevealed(uint256 indexed roomId, uint32[8] table, uint8[3] locks);

    // ---------------------------------------------------------------- errors

    error UnknownRoom();
    error NotHost();
    error RoomNotActive();
    error InvalidRecipe();
    error InvalidStone();
    error WrongPotionState(PotionState state);
    error WrongQuestionState(QuestionState state);
    error NotRevealing();
    error RevealTooEarly();

    // ---------------------------------------------------------------- modifiers

    modifier onlyHost(uint256 roomId) {
        Room storage room = _rooms[roomId];
        if (room.state == RoomState.None) revert UnknownRoom();
        if (msg.sender != room.host) revert NotHost();
        _;
    }

    modifier whileActive(uint256 roomId) {
        if (_rooms[roomId].state != RoomState.Active) revert RoomNotActive();
        _;
    }

    // ---------------------------------------------------------------- round

    /// @notice Open a room: draw the encrypted ingredient table and seal the encrypted stone locks.
    /// @param locks Goal index (0 leap, 1 giant, 2 tiny) for each stone (0 island, 1 ledge,
    ///        2 burrow), encrypted by the host with the relayer SDK for this contract.
    /// @return roomId The new room, hosted by msg.sender (the game server).
    function createRoom(externalEuint8[3] calldata locks, bytes calldata inputProof) external returns (uint256 roomId) {
        roomId = ++roomCount;
        Room storage room = _rooms[roomId];
        room.host = msg.sender;
        room.createdAt = uint64(block.timestamp);
        room.state = RoomState.Active;

        euint32[8] memory table = _drawTable();
        bytes32[8] memory tableHandles;
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) {
            FHE.allowThis(table[i]);
            room.table[i] = table[i];
            tableHandles[i] = euint32.unwrap(table[i]);
        }

        bytes32[3] memory lockHandles;
        for (uint256 s = 0; s < STONE_COUNT; s++) {
            euint8 lock = FHE.fromExternal(locks[s], inputProof);
            FHE.allowThis(lock);
            room.locks[s] = lock;
            lockHandles[s] = euint8.unwrap(lock);
        }

        emit RoomCreated(roomId, msg.sender, tableHandles, lockHandles);
    }

    /// @notice Brew 2-3 ingredients (catalogue indexes 0-7, repeats allowed) into an opaque potion.
    /// The recipe is public, as it is in the cauldron; its property sums stay encrypted.
    function brew(
        uint256 roomId,
        uint8[] calldata ingredientIds
    ) external onlyHost(roomId) whileActive(roomId) returns (uint256 potionId) {
        uint256 n = ingredientIds.length;
        if (n < MIN_INGREDIENTS || n > MAX_INGREDIENTS) revert InvalidRecipe();
        Room storage room = _rooms[roomId];

        euint32 sums;
        for (uint256 i = 0; i < n; i++) {
            uint8 id = ingredientIds[i];
            if (id >= INGREDIENT_COUNT) revert InvalidRecipe();
            sums = i == 0 ? room.table[id] : FHE.add(sums, room.table[id]);
        }
        FHE.allowThis(sums);

        potionId = ++room.potionCount;
        Potion storage potion = _potions[roomId][potionId];
        potion.state = PotionState.Brewed;
        potion.ingredientCount = uint8(n);
        potion.sums = sums;

        emit PotionBrewed(roomId, potionId, ingredientIds, euint32.unwrap(sums));
    }

    /// @notice Forget a brewed potion without revealing anything (it shattered on the floor).
    function discard(uint256 roomId, uint256 potionId) external onlyHost(roomId) {
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Brewed) revert WrongPotionState(potion.state);
        potion.state = PotionState.Discarded;
        emit PotionDiscarded(roomId, potionId);
    }

    /// @notice Drink a potion: mark only its derived effect publicly decryptable. Unstable potions
    /// (instability sum >= UNSTABLE_AT) release BACKFIRE_BIT alone, hiding their sums; stable ones
    /// release size, gravity and speed sums but never the instability sum.
    function drink(uint256 roomId, uint256 potionId) external onlyHost(roomId) whileActive(roomId) {
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Brewed) revert WrongPotionState(potion.state);

        // Stored instability field is sum + 3 per ingredient.
        uint32 unstableAt = uint32(uint8(UNSTABLE_AT + RANGE * int8(potion.ingredientCount))) << INSTABILITY_SHIFT;
        ebool unstable = FHE.ge(FHE.and(potion.sums, INSTABILITY_MASK), unstableAt);
        euint32 effect = FHE.select(unstable, FHE.asEuint32(BACKFIRE_BIT), FHE.and(potion.sums, SUMS_MASK));
        FHE.allowThis(effect);
        FHE.makePubliclyDecryptable(effect);

        potion.state = PotionState.Drinking;
        potion.effect = effect;
        emit DrinkRequested(roomId, potionId, euint32.unwrap(effect));
    }

    /// @notice Publish a drunk potion's effect, with the KMS proof from the relayer's
    /// publicDecrypt([effectHandle]). Permissionless: the proof is what is trusted.
    function finalizeDrink(
        uint256 roomId,
        uint256 potionId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Drinking) revert WrongPotionState(potion.state);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint32.unwrap(potion.effect);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        Effect memory effect = decodeEffect(abi.decode(abiEncodedCleartexts, (uint32)), potion.ingredientCount);
        potion.state = PotionState.Drunk;
        potion.revealed = effect;
        emit PotionDrunk(roomId, potionId, effect.size, effect.gravity, effect.speed, effect.backfire);
    }

    /// @notice Ask the sealed grimoire whether a drunk potion's effect opens a stone: yes or no,
    /// nothing else. Which goals the effect reaches is public (goalMask of the drunk effect);
    /// only "is this stone's lock among them" is computed under FHE and decrypted.
    function askStone(
        uint256 roomId,
        uint256 potionId,
        uint8 stone
    ) external onlyHost(roomId) whileActive(roomId) returns (uint256 questionId) {
        if (stone >= STONE_COUNT) revert InvalidStone();
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Drunk) revert WrongPotionState(potion.state);

        Room storage room = _rooms[roomId];
        questionId = ++room.questionCount;
        Question storage q = _questions[roomId][questionId];
        q.stone = stone;
        q.potionId = uint32(potionId);

        uint8 mask = goalMask(potion.revealed);
        if (mask == 0) {
            // Reaches no goal: the answer is "no" whatever the lock, nothing to decrypt.
            q.state = QuestionState.Answered;
            emit StoneAnswered(roomId, questionId, potionId, stone, false);
            return questionId;
        }

        euint8 lock = room.locks[stone];
        ebool opens;
        bool any;
        for (uint8 g = 0; g < GOAL_COUNT; g++) {
            if (mask & (uint8(1) << g) == 0) continue;
            ebool hit = FHE.eq(lock, g);
            opens = any ? FHE.or(opens, hit) : hit;
            any = true;
        }
        FHE.allowThis(opens);
        FHE.makePubliclyDecryptable(opens);

        q.state = QuestionState.Pending;
        q.answer = opens;
        emit StoneAsked(roomId, questionId, potionId, stone, ebool.unwrap(opens));
    }

    /// @notice Publish a stone answer with the KMS proof from publicDecrypt([answerHandle]).
    function finalizeStone(
        uint256 roomId,
        uint256 questionId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Question storage q = _questions[roomId][questionId];
        if (q.state != QuestionState.Pending) revert WrongQuestionState(q.state);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(q.answer);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        bool opens = abi.decode(abiEncodedCleartexts, (bool));
        q.state = QuestionState.Answered;
        q.opens = opens;
        emit StoneAnswered(roomId, questionId, q.potionId, q.stone, opens);
    }

    /// @notice End the round: mark the whole table and the locks publicly decryptable.
    /// The host may do it at any time; anyone may after REVEAL_TIMEOUT, so a host cannot
    /// withhold the proof of a fair round forever.
    function revealGrimoire(uint256 roomId) external {
        Room storage room = _rooms[roomId];
        if (room.state != RoomState.Active) revert RoomNotActive();
        if (msg.sender != room.host && block.timestamp < room.createdAt + REVEAL_TIMEOUT) revert RevealTooEarly();

        room.state = RoomState.Revealing;
        bytes32[11] memory handles;
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) {
            FHE.makePubliclyDecryptable(room.table[i]);
            handles[i] = euint32.unwrap(room.table[i]);
        }
        for (uint256 s = 0; s < STONE_COUNT; s++) {
            FHE.makePubliclyDecryptable(room.locks[s]);
            handles[INGREDIENT_COUNT + s] = euint8.unwrap(room.locks[s]);
        }
        emit RevealRequested(roomId, handles);
    }

    /// @notice Publish the revealed grimoire with the KMS proof from publicDecrypt(revealHandles).
    function finalizeReveal(
        uint256 roomId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Room storage room = _rooms[roomId];
        if (room.state != RoomState.Revealing) revert NotRevealing();

        bytes32[11] memory fixedHandles = revealHandles(roomId);
        bytes32[] memory handles = new bytes32[](11);
        for (uint256 i = 0; i < 11; i++) handles[i] = fixedHandles[i];
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        (uint32[8] memory table, uint8[3] memory locks) = abi.decode(abiEncodedCleartexts, (uint32[8], uint8[3]));
        room.state = RoomState.Revealed;
        room.revealedTable = table;
        room.revealedLocks = locks;
        emit GrimoireRevealed(roomId, table, locks);
    }

    // ---------------------------------------------------------------- views

    function roomInfo(
        uint256 roomId
    )
        external
        view
        returns (address host, uint64 createdAt, RoomState state, uint32 potionCount, uint32 questionCount)
    {
        Room storage r = _rooms[roomId];
        return (r.host, r.createdAt, r.state, r.potionCount, r.questionCount);
    }

    /// @notice The 11 ciphertext handles (8 table rows, then 3 locks): the room's commitment, and
    /// the list to pass to publicDecrypt for the reveal, in this order.
    function revealHandles(uint256 roomId) public view returns (bytes32[11] memory handles) {
        Room storage r = _rooms[roomId];
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) handles[i] = euint32.unwrap(r.table[i]);
        for (uint256 s = 0; s < STONE_COUNT; s++) handles[INGREDIENT_COUNT + s] = euint8.unwrap(r.locks[s]);
    }

    function potionInfo(
        uint256 roomId,
        uint256 potionId
    )
        external
        view
        returns (
            PotionState state,
            uint8 ingredientCount,
            bytes32 sumsHandle,
            bytes32 effectHandle,
            Effect memory effect
        )
    {
        Potion storage p = _potions[roomId][potionId];
        return (p.state, p.ingredientCount, euint32.unwrap(p.sums), euint32.unwrap(p.effect), p.revealed);
    }

    function questionInfo(
        uint256 roomId,
        uint256 questionId
    ) external view returns (QuestionState state, uint8 stone, uint32 potionId, bytes32 answerHandle, bool opens) {
        Question storage q = _questions[roomId][questionId];
        return (q.state, q.stone, q.potionId, ebool.unwrap(q.answer), q.opens);
    }

    /// @notice Revealed table (packed rows, catalogue order) and locks; zero until finalizeReveal.
    function revealedGrimoire(uint256 roomId) external view returns (uint32[8] memory table, uint8[3] memory locks) {
        Room storage r = _rooms[roomId];
        return (r.revealedTable, r.revealedLocks);
    }

    // ---------------------------------------------------------------- public rule helpers

    /// @notice Decode a released effect: fields hold sum + 3 per ingredient; BACKFIRE_BIT alone means backfire.
    function decodeEffect(uint32 packed, uint8 ingredientCount) public pure returns (Effect memory effect) {
        if (packed & BACKFIRE_BIT != 0) return Effect(0, 0, 0, true);
        int8 offset = RANGE * int8(ingredientCount);
        effect.size = int8(uint8(packed & FIELD_MASK)) - offset;
        effect.gravity = int8(uint8((packed >> FIELD_BITS) & FIELD_MASK)) - offset;
        effect.speed = int8(uint8((packed >> (2 * FIELD_BITS)) & FIELD_MASK)) - offset;
    }

    /// @notice Which potion goals an effect reaches, as bits (1 << GOAL_*). Integer, exact
    /// transcription of server/grimoire.js effectOf() then shared/physics.js reach() and the
    /// thresholds of shared/level.js POTION_GOALS, with factors scaled by 100:
    ///   scale  S = round2(2^(size/3)) in [40, 250],  gravity G = 100 + 20 g in [30, 200],
    ///   speed  V = 100 + 25 v in [50, 250]
    ///   tiny : height = 1.6 S/100 <= 0.95                     <=>  16 S <= 950
    ///   giant: climb = 20.25 S / (28 G) + 0.35 S/100 >= 1.7    <=>  10125 S + 49 S G >= 23800 G
    ///   leap : leap = 4.6 * 9 V S / (14 G 100) >= 6.25         <=>  207 V S >= 43750 G
    function goalMask(Effect memory effect) public pure returns (uint8 mask) {
        if (effect.backfire) return 0; // a backfire leaves the drinker unaffected
        uint256 s = _scaleX100(effect.size);
        uint256 g = uint256(_clamp(100 + 20 * int256(effect.gravity), 30, 200));
        uint256 v = uint256(_clamp(100 + 25 * int256(effect.speed), 50, 250));
        if (207 * v * s >= 43750 * g) mask |= uint8(1) << GOAL_LEAP;
        if (10125 * s + 49 * s * g >= 23800 * g) mask |= uint8(1) << GOAL_GIANT;
        if (16 * s <= 950) mask |= uint8(1) << GOAL_TINY;
    }

    // ---------------------------------------------------------------- internals

    /// Four fair tables generated by contracts/scripts/gen-profiles.mjs with server/grimoire.js's
    /// own drawTable(); test/BlindBrewGrimoire.ts checks each against isFair().
    function _profileSets() private pure returns (uint32[8][4] memory sets) {
        sets[0] = [uint32(1219), 134176, 196675, 132, 135330, 133217, 137222, 169158];
        sets[1] = [uint32(100451), 197700, 65699, 168997, 38049, 69825, 201766, 131268];
        sets[2] = [uint32(2144), 2181, 4294, 131236, 134305, 2242, 197665, 71844];
        sets[3] = [uint32(68678), 65696, 137414, 170117, 32929, 65732, 167108, 202821];
    }

    /// Encrypted draw: pick one of the fair sets with encrypted randomness, then an encrypted
    /// Fisher-Yates shuffle. Every swap index is a ciphertext, every swap an FHE.select, so the
    /// resulting assignment of profiles to ingredients is never visible to anyone.
    function _drawTable() private returns (euint32[8] memory t) {
        uint32[8][4] memory sets = _profileSets();
        euint8 setIndex = FHE.randEuint8(PROFILE_SET_COUNT);
        ebool[4] memory isSet;
        for (uint8 k = 1; k < PROFILE_SET_COUNT; k++) isSet[k] = FHE.eq(setIndex, k);
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) {
            euint32 row = FHE.asEuint32(sets[0][i]);
            for (uint256 k = 1; k < PROFILE_SET_COUNT; k++) row = FHE.select(isSet[k], FHE.asEuint32(sets[k][i]), row);
            t[i] = row;
        }

        for (uint16 i = INGREDIENT_COUNT - 1; i > 0; i--) {
            uint16 bound = i + 1;
            // Uniform in [0, i]: exact for powers of two, else a 16-bit draw reduced mod (i + 1)
            // (bias below 7 / 65536).
            euint16 j = (bound & (bound - 1)) == 0 ? FHE.randEuint16(bound) : FHE.rem(FHE.randEuint16(), bound);
            for (uint16 k = 0; k < i; k++) {
                ebool hit = FHE.eq(j, k);
                euint32 rowK = t[k];
                t[k] = FHE.select(hit, t[i], rowK);
                t[i] = FHE.select(hit, rowK, t[i]);
            }
        }
    }

    function _scaleX100(int8 size) private pure returns (uint256) {
        if (size <= -4) return 40;
        if (size >= 4) return 250;
        // round2(2 ** (size / 3)) * 100 for size in [-3, 3]
        uint16[7] memory table = [uint16(50), 63, 79, 100, 126, 159, 200];
        return table[uint256(int256(size) + 3)];
    }

    function _clamp(int256 v, int256 lo, int256 hi) private pure returns (int256) {
        return v < lo ? lo : (v > hi ? hi : v);
    }
}
