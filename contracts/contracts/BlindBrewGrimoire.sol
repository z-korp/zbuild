// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, ebool, euint8, euint16, euint32, euint256} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Blind Brew sealed grimoire
/// @author The Blind Brew authors (z-korp)
/// @notice On-chain, encrypted version of the game's secret grimoire (shared/grimoire.js).
/// @dev The secret of a room is its ingredient table: 8 ingredients x 4 hidden properties (size,
/// gravity, speed, instability), each in [-3, 3]. It is drawn here from encrypted randomness (an
/// encrypted choice among PROFILE_SET_COUNT public fair profile sets, then an encrypted Fisher-Yates
/// shuffle of which ingredient gets which profile), and no address has an ACL right on it: nobody,
/// the game server included, can decrypt it before the end-of-round reveal.
///
/// Which potion goal opens which portal stone is a public rule (stone s opens with goal s), fixed by
/// the level's geometry: the island needs a long leap, the ledge a high reach, the burrow a tiny
/// form. The host records a stone with openStone, which checks that rule on the effect finalizeDrink
/// stored for the taker's potion; once the three stones are open the room is won (RoomWon). The
/// round's outcome is thus on chain, derived from proven effects only.
///
/// During play the contract only releases, through Zama public decryption (KMS-signed, checked
/// with FHE.checkSignatures), the effect of each drunk potion: its size, gravity and speed sums, or
/// "backfire", never the ingredients' values and never the instability sum. At the end,
/// revealGrimoire publishes the whole table, so anyone can check every effect against it.
///
/// One value is private instead of public: the tasting note. When brew() names the potion's brewer
/// (the player's session address), the contract derives from the encrypted sums whether the potion
/// is unstable and grants that ebool to the brewer alone (FHE.allow): the brewer decrypts it with
/// Zama user decryption (EIP-712 signed by that address), and nobody else can, the host included.
///
/// A second private value makes the game co-operative: the clue. sealClue() grants one player one
/// field of the table (one ingredient, one property), read the same way. The contract, not the
/// host, picks which field (clueSubject): each of a room's MAX_CLUES clues is about a different
/// ingredient, so players hold different facts and gain by telling each other.
///
/// Encoding: each ingredient is one euint32 packing its 4 properties, FIELD_BITS bits each, stored
/// as value + RANGE (so >= 0): bits 0-4 size, 5-9 gravity, 10-14 speed, 15-19 instability.
/// Brewing is then a plain FHE.add of 2-3 packed values (a field holds at most 3 * 6 = 18 < 32,
/// no carry). The public rules mirror shared/grimoire.js (MIN_INGREDIENTS, MAX_INGREDIENTS,
/// UNSTABLE_AT) and the goals of shared/level.js POTION_GOALS through shared/physics.js reach().
contract BlindBrewGrimoire is ZamaEthereumConfig {
    // ---------------------------------------------------------------- public rules

    /// @notice Ingredients in the catalogue (shared/grimoire.js INGREDIENTS order).
    uint8 public constant INGREDIENT_COUNT = 8;
    /// @notice Portal stones (shared/level.js STONE_SPOTS order: island, ledge, burrow).
    uint8 public constant STONE_COUNT = 3;
    /// @notice Fewest ingredients in a potion.
    uint8 public constant MIN_INGREDIENTS = 2;
    /// @notice Most ingredients in a potion.
    uint8 public constant MAX_INGREDIENTS = 3;
    /// @notice Every property of an ingredient lies in [-RANGE, RANGE].
    int8 public constant RANGE = 3;
    /// @notice A potion whose instability sum reaches this backfires.
    int8 public constant UNSTABLE_AT = 3;
    /// @notice Delay after createRoom from which anyone, not only the host, may reveal the room.
    /// @dev Counted from creation, not from the last action: well over a round (11 minutes).
    uint40 public constant REVEAL_TIMEOUT = 1 hours;
    /// @notice Fair profile sets the table is drawn from (32 x 8! = 1 290 240 possible tables).
    uint8 public constant PROFILE_SET_COUNT = 32;

    /// @notice Hidden properties per ingredient: size, gravity, speed, instability (field order).
    uint8 public constant PROPERTY_COUNT = 4;
    /// @notice Private clues a room can seal: one per player of a full party.
    uint8 public constant MAX_CLUES = 8;

    /// @notice Goal index of a long leap (opens the island, stone 0).
    uint8 public constant GOAL_LEAP = 0;
    /// @notice Goal index of a high reach (opens the ledge, stone 1).
    uint8 public constant GOAL_GIANT = 1;
    /// @notice Goal index of a tiny form (opens the burrow, stone 2).
    uint8 public constant GOAL_TINY = 2;

    /// @notice Released effect of a backfiring potion: this bit alone, its sums hidden.
    uint32 public constant BACKFIRE_BIT = uint32(1) << 15;

    /// Bits per property field in a packed row or sum.
    uint32 private constant FIELD_BITS = 5;
    /// One property field.
    uint32 private constant FIELD_MASK = 31;
    /// The size, gravity and speed fields: what a stable drink releases.
    uint32 private constant SUMS_MASK = (uint32(1) << 15) - 1;
    /// Position of the instability field, never released during play.
    uint32 private constant INSTABILITY_SHIFT = 15;
    /// The instability field.
    uint32 private constant INSTABILITY_MASK = FIELD_MASK << INSTABILITY_SHIFT;
    /// Every stone open: the room is won.
    uint8 private constant ALL_STONES = uint8((1 << STONE_COUNT) - 1);
    /// Bits per table row in a packed profile set (_profileSets): 8 rows x 32 bits = one uint256.
    uint8 private constant ROW_BITS = 32;

    // ---------------------------------------------------------------- state

    /// @notice Life of a room: Active while played, Revealing once revealGrimoire ran, Revealed once
    /// finalizeReveal published the table.
    enum RoomState {
        None,
        Active,
        Revealing,
        Revealed
    }

    /// @notice Life of a potion: Brewed, then Drinking (effect public, awaiting its proof) and Drunk
    /// (effect published), or Discarded (never decrypted).
    enum PotionState {
        None,
        Brewed,
        Drinking,
        Drunk,
        Discarded
    }

    /// @notice Plaintext effect of a drunk potion: its property sums, or backfire (sums then 0).
    struct Effect {
        int8 size;
        int8 gravity;
        int8 speed;
        bool backfire;
    }

    /// @notice One brewed potion of a room.
    struct Potion {
        PotionState state;
        uint8 ingredientCount;
        address brewer; // the only address allowed to decrypt `note`; zero when brewed without one
        euint32 sums; // packed property sums, offset by RANGE per ingredient
        euint32 effectHandle; // what drink() releases: masked sums, or BACKFIRE_BIT
        Effect effect; // that value in clear, once finalizeDrink checked its proof
        ebool note; // private tasting note: whether the potion is unstable
    }

    /// @notice One player's private clue: one field of the room's table, granted to that player alone.
    struct Clue {
        bool isSealed;
        uint8 ingredient; // catalogue index of the ingredient the clue is about
        uint8 property; // which of its properties (0 size, 1 gravity, 2 speed, 3 instability)
        euint32 value; // that property, stored as value + RANGE
    }

    /// @notice One room: its host, its encrypted table, its opened stones and, once revealed, the
    /// table in clear. The header (host to clueCount) fits one storage slot.
    struct Room {
        address host;
        uint40 createdAt;
        RoomState state;
        uint8 stonesOpened; // bit s: stone s was taken with a proven effect that opens it
        uint16 potionCount;
        uint8 clueCount; // clues sealed so far, at most MAX_CLUES
        euint32[INGREDIENT_COUNT] table;
        uint32[INGREDIENT_COUNT] revealedTable;
    }

    /// @notice Rooms created so far; room ids run from 1 to roomCount.
    uint256 public roomCount;
    mapping(uint256 roomId => Room room) private _rooms;
    mapping(uint256 roomId => mapping(uint256 potionId => Potion potion)) private _potions;
    mapping(uint256 roomId => mapping(address player => Clue clue)) private _clues;

    // ---------------------------------------------------------------- events

    /// @notice A room opened with a freshly drawn, encrypted table.
    /// @param roomId The new room.
    /// @param host The game server's wallet, the only address that may play the room.
    /// @param tableHandles The table's 8 ciphertext handles: the room's commitment.
    event RoomCreated(uint256 indexed roomId, address indexed host, bytes32[INGREDIENT_COUNT] tableHandles);

    /// @notice A potion was brewed; its recipe is public, its sums stay encrypted.
    /// @param roomId The room.
    /// @param potionId The new potion, numbered from 1 in its room.
    /// @param ingredientIds Its ingredients, catalogue indexes.
    /// @param sumsHandle Ciphertext handle of its packed property sums.
    event PotionBrewed(uint256 indexed roomId, uint256 indexed potionId, uint8[] ingredientIds, bytes32 sumsHandle);

    /// @notice A potion's private tasting note was sealed for its brewer alone.
    /// @param roomId The room.
    /// @param potionId The potion.
    /// @param brewer The only address the note is granted to (user decryption).
    /// @param noteHandle Ciphertext handle of the note (an ebool: true when the potion is unstable).
    event TastingNoteSealed(
        uint256 indexed roomId,
        uint256 indexed potionId,
        address indexed brewer,
        bytes32 noteHandle
    );

    /// @notice A player's private clue was sealed for that player alone.
    /// @param roomId The room.
    /// @param player The only address the clue is granted to (user decryption).
    /// @param index The clue's rank in its room, from 0: it fixes the subject (clueSubject).
    /// @param ingredient Catalogue index of the ingredient the clue is about.
    /// @param property Which property of it (0 size, 1 gravity, 2 speed, 3 instability).
    /// @param clueHandle Ciphertext handle of that property, stored as value + RANGE.
    event ClueSealed(
        uint256 indexed roomId,
        address indexed player,
        uint8 index,
        uint8 ingredient,
        uint8 property,
        bytes32 clueHandle
    );

    /// @notice A brewed potion was thrown away, never decrypted.
    /// @param roomId The room.
    /// @param potionId The potion.
    event PotionDiscarded(uint256 indexed roomId, uint256 indexed potionId);

    /// @notice A potion was drunk: its effect handle is now publicly decryptable.
    /// @param roomId The room.
    /// @param potionId The potion.
    /// @param effectHandle Ciphertext handle of the effect, to pass to the relayer's publicDecrypt.
    event DrinkRequested(uint256 indexed roomId, uint256 indexed potionId, bytes32 effectHandle);

    /// @notice A drunk potion's effect, checked against its KMS proof.
    /// @param roomId The room.
    /// @param potionId The potion.
    /// @param size Size sum (0 on backfire).
    /// @param gravity Gravity sum (0 on backfire).
    /// @param speed Speed sum (0 on backfire).
    /// @param backfire Whether the potion was unstable.
    event PotionDrunk(
        uint256 indexed roomId,
        uint256 indexed potionId,
        int8 size,
        int8 gravity,
        int8 speed,
        bool backfire
    );

    /// @notice The round ended: the table's handles are now publicly decryptable.
    /// @param roomId The room.
    /// @param handles The table's handles, in the order publicDecrypt and finalizeReveal expect.
    event RevealRequested(uint256 indexed roomId, bytes32[INGREDIENT_COUNT] handles);

    /// @notice The room's table in clear, checked against its KMS proof.
    /// @param roomId The room.
    /// @param table Packed rows in catalogue order (see the encoding above).
    event GrimoireRevealed(uint256 indexed roomId, uint32[INGREDIENT_COUNT] table);

    /// @notice A stone was taken by a drinker whose proven effect opens it.
    /// @param roomId The room.
    /// @param stone The stone (0 island, 1 ledge, 2 burrow).
    /// @param potionId The drunk potion whose stored effect opened it.
    event StoneOpened(uint256 indexed roomId, uint8 indexed stone, uint256 potionId);

    /// @notice Every stone of the room is open: the round is won.
    /// @param roomId The room.
    event RoomWon(uint256 indexed roomId);

    // ---------------------------------------------------------------- errors

    /// @notice No room has this id.
    error UnknownRoom();
    /// @notice Only the room's host may do this.
    error NotHost();
    /// @notice The room is not in the state this call needs.
    /// @param state The room's current state.
    error WrongRoomState(RoomState state);
    /// @notice A recipe needs MIN_INGREDIENTS to MAX_INGREDIENTS catalogue indexes.
    error InvalidRecipe();
    /// @notice Stones are numbered 0 to STONE_COUNT - 1.
    error InvalidStone();
    /// @notice The potion is not in the state this call needs.
    /// @param state The potion's current state.
    error WrongPotionState(PotionState state);
    /// @notice Only the host may reveal before REVEAL_TIMEOUT.
    error RevealTooEarly();
    /// @notice The potion's proven effect does not open this stone.
    error StoneStaysShut();
    /// @notice This stone was already opened in this room.
    error StoneAlreadyOpen();
    /// @notice A clue needs a player address.
    error InvalidPlayer();
    /// @notice This player already has a clue in this room.
    error ClueAlreadySealed();
    /// @notice The room already sealed MAX_CLUES clues.
    error NoClueLeft();

    // ---------------------------------------------------------------- modifiers

    /// @notice The room exists and the caller is its host.
    /// @param roomId The room.
    modifier onlyHost(uint256 roomId) {
        Room storage room = _rooms[roomId];
        if (room.state == RoomState.None) revert UnknownRoom();
        if (msg.sender != room.host) revert NotHost();
        _;
    }

    /// @notice The room exists and is in `expected` state.
    /// @param roomId The room.
    /// @param expected The state the call needs.
    modifier inState(uint256 roomId, RoomState expected) {
        RoomState state = _rooms[roomId].state;
        if (state == RoomState.None) revert UnknownRoom();
        if (state != expected) revert WrongRoomState(state);
        _;
    }

    // ---------------------------------------------------------------- round

    /// @notice Open a room: draw its encrypted ingredient table.
    /// @return roomId The new room, hosted by msg.sender (the game server's wallet).
    function createRoom() external returns (uint256 roomId) {
        roomId = ++roomCount;
        Room storage room = _rooms[roomId];
        room.host = msg.sender;
        room.createdAt = uint40(block.timestamp);
        room.state = RoomState.Active;

        euint32[INGREDIENT_COUNT] memory table = _drawTable();
        bytes32[INGREDIENT_COUNT] memory tableHandles;
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) {
            FHE.allowThis(table[i]);
            room.table[i] = table[i];
            tableHandles[i] = euint32.unwrap(table[i]);
        }
        emit RoomCreated(roomId, msg.sender, tableHandles);
    }

    /// @notice Brew 2-3 ingredients (catalogue indexes, repeats allowed) into an opaque potion.
    /// The recipe is public, as it is in the cauldron; its property sums stay encrypted. A non-zero
    /// `brewer` also gets the potion's private tasting note (is it unstable?), granted to it alone.
    /// @param roomId The room.
    /// @param ingredientIds The ingredients' catalogue indexes (0 to INGREDIENT_COUNT - 1).
    /// @param brewer The brewing player's session address, or zero for no tasting note (a bot).
    /// @return potionId The new potion, numbered from 1 in its room.
    function brew(
        uint256 roomId,
        uint8[] calldata ingredientIds,
        address brewer
    ) external onlyHost(roomId) inState(roomId, RoomState.Active) returns (uint256 potionId) {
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

        if (brewer != address(0)) _sealNote(roomId, potionId, potion, brewer);
    }

    /// @notice Seal a player's private clue: one property of one ingredient, granted to `player`
    /// alone. One clue per player and MAX_CLUES per room; the contract picks its subject from the
    /// clue's rank (clueSubject), so the host chooses neither the ingredient nor the property.
    /// @param roomId The room.
    /// @param player The player's session address.
    function sealClue(uint256 roomId, address player) external onlyHost(roomId) inState(roomId, RoomState.Active) {
        if (player == address(0)) revert InvalidPlayer();
        Clue storage clue = _clues[roomId][player];
        if (clue.isSealed) revert ClueAlreadySealed();
        Room storage room = _rooms[roomId];
        uint8 index = room.clueCount;
        if (index == MAX_CLUES) revert NoClueLeft();
        room.clueCount = index + 1;

        (uint8 ingredient, uint8 property) = clueSubject(roomId, index);
        // One field of the packed row and nothing else of it. User decryption needs both the
        // contract and the user on the handle's ACL, hence allowThis too; no other address is added.
        euint32 value = FHE.and(FHE.shr(room.table[ingredient], property * uint8(FIELD_BITS)), FIELD_MASK);
        FHE.allowThis(value);
        FHE.allow(value, player);

        clue.isSealed = true;
        clue.ingredient = ingredient;
        clue.property = property;
        clue.value = value;
        emit ClueSealed(roomId, player, index, ingredient, property, euint32.unwrap(value));
    }

    /// @notice Forget a brewed potion without revealing anything (it shattered on the floor).
    /// @param roomId The room.
    /// @param potionId The potion.
    function discard(uint256 roomId, uint256 potionId) external onlyHost(roomId) inState(roomId, RoomState.Active) {
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Brewed) revert WrongPotionState(potion.state);
        potion.state = PotionState.Discarded;
        emit PotionDiscarded(roomId, potionId);
    }

    /// @notice Drink a potion: mark only its derived effect publicly decryptable. Unstable potions
    /// (instability sum >= UNSTABLE_AT) release BACKFIRE_BIT alone, hiding their sums; stable ones
    /// release size, gravity and speed sums but never the instability sum.
    /// @param roomId The room.
    /// @param potionId The potion.
    function drink(uint256 roomId, uint256 potionId) external onlyHost(roomId) inState(roomId, RoomState.Active) {
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Brewed) revert WrongPotionState(potion.state);

        ebool unstable = _unstable(potion.sums, potion.ingredientCount);
        euint32 effect = FHE.select(unstable, FHE.asEuint32(BACKFIRE_BIT), FHE.and(potion.sums, SUMS_MASK));
        // No allowThis: the handle is never an operand again, and the transient allowance of this
        // call is all makePubliclyDecryptable needs.
        FHE.makePubliclyDecryptable(effect);

        potion.state = PotionState.Drinking;
        potion.effectHandle = effect;
        emit DrinkRequested(roomId, potionId, euint32.unwrap(effect));
    }

    /// @notice Publish a drunk potion's effect. Permissionless: the KMS proof is what is trusted.
    /// It may land after the reveal: the effect was public since drink().
    /// @param roomId The room.
    /// @param potionId The potion.
    /// @param abiEncodedCleartexts The relayer's publicDecrypt([effectHandle]) cleartext (one uint32).
    /// @param decryptionProof The KMS signatures over it.
    function finalizeDrink(
        uint256 roomId,
        uint256 potionId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external {
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Drinking) revert WrongPotionState(potion.state);

        Effect memory effect = _decodeEffect(abi.decode(abiEncodedCleartexts, (uint32)), potion.ingredientCount);
        potion.state = PotionState.Drunk;
        potion.effect = effect;
        // Checked last (checks-effects-interactions): a bad proof reverts the whole call
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint32.unwrap(potion.effectHandle);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        emit PotionDrunk(roomId, potionId, effect.size, effect.gravity, effect.speed, effect.backfire);
    }

    /// @notice Record that a player took a stone: allowed only if the stored, proven effect of the
    /// potion they drank opens it (public rule, opensStone). The third stone wins the room.
    /// @param roomId The room.
    /// @param potionId The drunk potion whose effect the taker is under.
    /// @param stone The stone (0 island, 1 ledge, 2 burrow).
    function openStone(
        uint256 roomId,
        uint256 potionId,
        uint8 stone
    ) external onlyHost(roomId) inState(roomId, RoomState.Active) {
        if (stone >= STONE_COUNT) revert InvalidStone();
        Potion storage potion = _potions[roomId][potionId];
        if (potion.state != PotionState.Drunk) revert WrongPotionState(potion.state);
        if (goalMask(potion.effect) & (uint8(1) << stone) == 0) revert StoneStaysShut();
        Room storage room = _rooms[roomId];
        uint8 bit = uint8(1) << stone;
        if (room.stonesOpened & bit != 0) revert StoneAlreadyOpen();
        room.stonesOpened |= bit;
        emit StoneOpened(roomId, stone, potionId);
        if (room.stonesOpened == ALL_STONES) emit RoomWon(roomId);
    }

    /// @notice End the round: mark the whole table publicly decryptable. The host may do it at any
    /// time; anyone may after REVEAL_TIMEOUT, so a host cannot withhold the proof of a round forever.
    /// @param roomId The room.
    function revealGrimoire(uint256 roomId) external inState(roomId, RoomState.Active) {
        Room storage room = _rooms[roomId];
        if (msg.sender != room.host && block.timestamp < room.createdAt + REVEAL_TIMEOUT) revert RevealTooEarly();

        room.state = RoomState.Revealing;
        bytes32[INGREDIENT_COUNT] memory handles;
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) {
            FHE.makePubliclyDecryptable(room.table[i]);
            handles[i] = euint32.unwrap(room.table[i]);
        }
        emit RevealRequested(roomId, handles);
    }

    /// @notice Publish the revealed table. Permissionless: the KMS proof is what is trusted.
    /// @param roomId The room.
    /// @param abiEncodedCleartexts The relayer's publicDecrypt(revealHandles(roomId)) cleartext (uint32[8]).
    /// @param decryptionProof The KMS signatures over it.
    function finalizeReveal(
        uint256 roomId,
        bytes calldata abiEncodedCleartexts,
        bytes calldata decryptionProof
    ) external inState(roomId, RoomState.Revealing) {
        Room storage room = _rooms[roomId];
        // solc accepts only a literal length in abi.decode's type list: 8 is INGREDIENT_COUNT
        uint32[INGREDIENT_COUNT] memory table = abi.decode(abiEncodedCleartexts, (uint32[8]));
        room.state = RoomState.Revealed;
        room.revealedTable = table;
        // Checked last (checks-effects-interactions): a bad proof reverts the whole call
        bytes32[INGREDIENT_COUNT] memory fixedHandles = revealHandles(roomId);
        bytes32[] memory handles = new bytes32[](INGREDIENT_COUNT);
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) handles[i] = fixedHandles[i];
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        emit GrimoireRevealed(roomId, table);
    }

    // ---------------------------------------------------------------- views

    /// @notice A room's public state.
    /// @param roomId The room.
    /// @return host The game server's wallet that plays it.
    /// @return createdAt Block timestamp of createRoom.
    /// @return state Its state.
    /// @return potionCount Potions brewed so far (a fresh room has 0).
    /// @return stonesOpened Bit s set once stone s was opened (openStone).
    /// @return won Whether every stone is open.
    function roomInfo(
        uint256 roomId
    )
        external
        view
        returns (address host, uint40 createdAt, RoomState state, uint16 potionCount, uint8 stonesOpened, bool won)
    {
        Room storage r = _rooms[roomId];
        return (r.host, r.createdAt, r.state, r.potionCount, r.stonesOpened, r.stonesOpened == ALL_STONES);
    }

    /// @notice The table's ciphertext handles in catalogue order: the room's commitment, and the
    /// list to pass to publicDecrypt for the reveal, in this order.
    /// @param roomId The room.
    /// @return handles One handle per ingredient.
    function revealHandles(uint256 roomId) public view returns (bytes32[INGREDIENT_COUNT] memory handles) {
        Room storage r = _rooms[roomId];
        for (uint256 i = 0; i < INGREDIENT_COUNT; i++) handles[i] = euint32.unwrap(r.table[i]);
    }

    /// @notice A potion's public state.
    /// @param roomId The room.
    /// @param potionId The potion.
    /// @return state Its state.
    /// @return ingredientCount How many ingredients it holds.
    /// @return sumsHandle Ciphertext handle of its sums (never decryptable).
    /// @return effectHandle Ciphertext handle of its effect, once drunk.
    /// @return effect Its effect, once finalizeDrink published it.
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
        return (p.state, p.ingredientCount, euint32.unwrap(p.sums), euint32.unwrap(p.effectHandle), p.effect);
    }

    /// @notice A potion's private tasting note: only `brewer` may decrypt it (user decryption).
    /// @param roomId The room.
    /// @param potionId The potion.
    /// @return brewer The address the note is granted to; zero when it has none.
    /// @return noteHandle Ciphertext handle of the note (an ebool: true when unstable).
    function tastingNote(uint256 roomId, uint256 potionId) external view returns (address brewer, bytes32 noteHandle) {
        Potion storage p = _potions[roomId][potionId];
        return (p.brewer, ebool.unwrap(p.note));
    }

    /// @notice A player's private clue: only `player` may decrypt it (user decryption).
    /// @param roomId The room.
    /// @param player The player's session address.
    /// @return isSealed Whether this player has a clue in this room.
    /// @return ingredient Catalogue index of the ingredient it is about.
    /// @return property Which property of it (0 size, 1 gravity, 2 speed, 3 instability).
    /// @return clueHandle Ciphertext handle of that property, stored as value + RANGE.
    function clueOf(
        uint256 roomId,
        address player
    ) external view returns (bool isSealed, uint8 ingredient, uint8 property, bytes32 clueHandle) {
        Clue storage c = _clues[roomId][player];
        return (c.isSealed, c.ingredient, c.property, euint32.unwrap(c.value));
    }

    /// @notice Clues sealed in a room so far: compare it with the number of players.
    /// @param roomId The room.
    /// @return count Clues sealed, at most MAX_CLUES.
    function clueCount(uint256 roomId) external view returns (uint8 count) {
        return _rooms[roomId].clueCount;
    }

    /// @notice The subject of a room's clue number `index`. Public rule, mirrored by
    /// shared/grimoire.js clueSubject(): the MAX_CLUES clues of a room are about MAX_CLUES different
    /// ingredients (3 is coprime with INGREDIENT_COUNT), and neighbours differ in property.
    /// @param roomId The room: it shifts the subjects, so they change from round to round.
    /// @param index The clue's rank in the room, from 0.
    /// @return ingredient Catalogue index of the ingredient.
    /// @return property The property (0 size, 1 gravity, 2 speed, 3 instability).
    function clueSubject(uint256 roomId, uint8 index) public pure returns (uint8 ingredient, uint8 property) {
        uint256 seed = roomId % (INGREDIENT_COUNT * PROPERTY_COUNT);
        ingredient = uint8((seed + 3 * uint256(index)) % INGREDIENT_COUNT);
        property = uint8((seed + index) % PROPERTY_COUNT);
    }

    /// @notice The revealed table (packed rows, catalogue order); zero until finalizeReveal.
    /// @param roomId The room.
    /// @return table One packed row per ingredient.
    function revealedGrimoire(uint256 roomId) external view returns (uint32[INGREDIENT_COUNT] memory table) {
        return _rooms[roomId].revealedTable;
    }

    // ---------------------------------------------------------------- public rule helpers

    /// Decode a released effect: fields hold sum + RANGE per ingredient; BACKFIRE_BIT alone means
    /// backfire. ingredientCount comes from brew(), so it is within [MIN_INGREDIENTS, MAX_INGREDIENTS].
    function _decodeEffect(uint32 packed, uint8 ingredientCount) private pure returns (Effect memory effect) {
        if (packed & BACKFIRE_BIT != 0) return Effect(0, 0, 0, true);
        int8 offset = RANGE * int8(ingredientCount);
        effect.size = int8(uint8(packed & FIELD_MASK)) - offset;
        effect.gravity = int8(uint8((packed >> FIELD_BITS) & FIELD_MASK)) - offset;
        effect.speed = int8(uint8((packed >> (2 * FIELD_BITS)) & FIELD_MASK)) - offset;
    }

    /// @notice Which potion goals an effect reaches, as bits (1 << GOAL_*). Integer, exact
    /// transcription of shared/grimoire.js effectOf() then shared/physics.js reach() and the
    /// thresholds of shared/level.js POTION_GOALS, with factors scaled by 100:
    ///   scale  S = round2(2^(size/3)) in [40, 250],  gravity G = 100 + 20 g in [30, 200],
    ///   speed  V = 100 + 25 v in [50, 250]
    ///   tiny : height = 1.6 S/100 <= 0.95                     <=>  16 S <= 950
    ///   giant: climb = 20.25 S / (28 G) + 0.35 S/100 >= 1.7    <=>  10125 S + 49 S G >= 23800 G
    ///   leap : leap = 4.6 * 9 V S / (14 G 100) >= 6.25         <=>  207 V S >= 43750 G
    /// @param effect A drunk potion's effect.
    /// @return mask The goals it reaches.
    function goalMask(Effect memory effect) public pure returns (uint8 mask) {
        if (effect.backfire) return 0; // a backfire leaves the drinker unaffected
        uint256 s = _scaleX100(effect.size);
        uint256 g = uint256(_clamp(100 + 20 * int256(effect.gravity), 30, 200));
        uint256 v = uint256(_clamp(100 + 25 * int256(effect.speed), 50, 250));
        if (207 * v * s >= 43750 * g) mask |= uint8(1) << GOAL_LEAP;
        if (10125 * s + 49 * s * g >= 23800 * g) mask |= uint8(1) << GOAL_GIANT;
        if (16 * s <= 950) mask |= uint8(1) << GOAL_TINY;
    }

    /// @notice Whether a drunk potion's stored effect opens a stone. Public rule: stone s opens with
    /// goal s (the island with a long leap, the ledge with a high reach, the burrow with a tiny form).
    /// @param roomId The room.
    /// @param potionId The potion; false until finalizeDrink stored its effect.
    /// @param stone The stone (0 island, 1 ledge, 2 burrow).
    /// @return opens Whether its drinker can take that stone.
    function opensStone(uint256 roomId, uint256 potionId, uint8 stone) external view returns (bool opens) {
        if (stone >= STONE_COUNT) revert InvalidStone();
        Potion storage potion = _potions[roomId][potionId];
        return potion.state == PotionState.Drunk && goalMask(potion.effect) & (uint8(1) << stone) != 0;
    }

    // ---------------------------------------------------------------- internals

    /// PROFILE_SET_COUNT fair tables generated by contracts/scripts/gen-profiles.mjs with the game's
    /// own drawTable(), each a different multiset of profiles; test/BlindBrewGrimoire.ts checks each
    /// against isFair(). One uint256 per set: row i (catalogue order) in bits 32i..32i+31.
    function _profileSets() private pure returns (uint256[PROFILE_SET_COUNT] memory sets) {
        sets[0] = 0x000294c60002180600020861000210a2000000840003004300020c20000004c3;
        sets[1] = 0x000200c400031426000110c1000094a100029425000100a30003044400018863;
        sets[2] = 0x000118a400030421000008c200020ca1000200a4000010c60000088500000860;
        sets[3] = 0x0003184500028cc4000100c4000080a100029885000218c6000100a000010c46;
        sets[4] = 0x0003142100009022000208c200030c8100008063000284840000908300001085;
        sets[5] = 0x00021063000314a3000080c2000014c6000314a6000200a200008cc200010403;
        sets[6] = 0x000084600003188100011022000188c4000294a0000284430002804600011065;
        sets[7] = 0x00021402000098c30001040200020866000310a0000118010002088500031841;
        sets[8] = 0x000300420001048400010441000210230002806500010462000204c500021482;
        sets[9] = 0x000104a100010c41000280450001008200001886000208c400020ca400030026;
        sets[10] = 0x000090a30000906300010c2600030c61000284c0000190c40002946500030c64;
        sets[11] = 0x0001000200010825000004c30000086400011040000314a000028484000284c2;
        sets[12] = 0x000018c3000198c400018c860000844600029443000304200002186100019880;
        sets[13] = 0x0002948600001462000210c10003186000030820000000250000146500020cc1;
        sets[14] = 0x000310a20002888600000024000218a400009080000288440002048400010461;
        sets[15] = 0x0002848400000ca40000106200011063000194450002808500021441000280c0;
        sets[16] = 0x00030c44000218a40001902400018c0100018c81000094c60002002200030c63;
        sets[17] = 0x000298c100010c84000110a000010c420000148500029801000010c600031462;
        sets[18] = 0x00009461000208c0000108c3000280a200030861000300a1000090c300019445;
        sets[19] = 0x0001906300008ca300020c2300021481000290a500020ca100011843000084a2;
        sets[20] = 0x0000106100030c85000308c6000200a200000c8300028c84000198c400019081;
        sets[21] = 0x00000463000308650001002600030c230001008000020400000284a500020441;
        sets[22] = 0x000104a300028481000208410003040100018460000204c40000148300021486;
        sets[23] = 0x0003100400000c4500028085000104800001806100021482000184c300031426;
        sets[24] = 0x000088c6000008620000808500021820000290a40002806300029085000280c0;
        sets[25] = 0x0000082400028c02000010c1000204a500008022000300620002146200029885;
        sets[26] = 0x00018422000184a1000114a200001826000204a0000180c400029806000288c4;
        sets[27] = 0x00018c63000294c2000018c1000310a200001044000194a1000298a300030884;
        sets[28] = 0x00020405000080010003106500020801000100c6000014c0000208a400030c80;
        sets[29] = 0x00020425000098c100020820000210c100000086000184a200031085000184c4;
        sets[30] = 0x000108c200030c030000006500030402000004a200001025000214c100020862;
        sets[31] = 0x00010402000000a3000190200002184600018cc4000304c500028466000298c3;
    }

    /// Encrypted draw: pick one fair set with encrypted randomness, then an encrypted Fisher-Yates
    /// shuffle. Every choice is a ciphertext and every swap an FHE.select, so neither the set nor
    /// the assignment of profiles to ingredients is ever visible to anyone.
    function _drawTable() private returns (euint32[INGREDIENT_COUNT] memory t) {
        // The set: a 5-bit encrypted index read bit by bit down a binary tree of selects over the
        // packed sets (PROFILE_SET_COUNT - 1 selects, depth 5). The sets are public constants, so
        // FHE.asEuint256 only wraps them (trivial encryption) for FHE.select.
        uint256[PROFILE_SET_COUNT] memory sets = _profileSets();
        euint256[PROFILE_SET_COUNT] memory level;
        for (uint256 k = 0; k < PROFILE_SET_COUNT; k++) level[k] = FHE.asEuint256(sets[k]);
        euint8 setIndex = FHE.randEuint8(PROFILE_SET_COUNT);
        uint256 width = PROFILE_SET_COUNT;
        for (uint8 b = 0; width > 1; b++) {
            ebool bit = FHE.asEbool(FHE.and(setIndex, uint8(1) << b));
            width /= 2;
            for (uint256 k = 0; k < width; k++) level[k] = FHE.select(bit, level[2 * k + 1], level[2 * k]);
        }
        euint256 packed = level[0];
        for (uint8 i = 0; i < INGREDIENT_COUNT; i++) {
            t[i] = FHE.asEuint32(i == 0 ? packed : FHE.shr(packed, i * ROW_BITS));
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

    /// Derive a potion's tasting note and grant it to `brewer` alone. User decryption needs both
    /// the contract and the user on the handle's ACL, hence allowThis too; no other address is added.
    function _sealNote(uint256 roomId, uint256 potionId, Potion storage potion, address brewer) private {
        ebool note = _unstable(potion.sums, potion.ingredientCount);
        FHE.allowThis(note);
        FHE.allow(note, brewer);
        potion.brewer = brewer;
        potion.note = note;
        emit TastingNoteSealed(roomId, potionId, brewer, ebool.unwrap(note));
    }

    /// Whether packed sums of `ingredientCount` ingredients backfire: their instability sum reaches
    /// UNSTABLE_AT (the stored field is sum + RANGE per ingredient).
    function _unstable(euint32 sums, uint8 ingredientCount) private returns (ebool) {
        uint32 unstableAt = uint32(uint8(UNSTABLE_AT + RANGE * int8(ingredientCount))) << INSTABILITY_SHIFT;
        return FHE.ge(FHE.and(sums, INSTABILITY_MASK), unstableAt);
    }

    /// round2(2 ** (size / 3)) * 100, clamped to [40, 250].
    function _scaleX100(int8 size) private pure returns (uint256) {
        if (size <= -4) return 40;
        if (size >= 4) return 250;
        uint16[7] memory scales = [uint16(50), 63, 79, 100, 126, 159, 200];
        return scales[uint256(int256(size) + RANGE)];
    }

    /// v bounded to [lo, hi] (the game clamps each physics factor the same way).
    function _clamp(int256 v, int256 lo, int256 hi) private pure returns (int256) {
        return v < lo ? lo : (v > hi ? hi : v);
    }
}
