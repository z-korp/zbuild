// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {FHE, euint16} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721Enumerable} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721Enumerable.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title Blind Brew rooms
/// @author The Blind Brew authors (z-korp)
/// @notice The part of BlindBrewGrimoire this contract reads: who hosts a room and whether it was won.
interface IBlindBrewRooms {
    /// @notice A room's public state (BlindBrewGrimoire.roomInfo).
    /// @param roomId The room.
    /// @return host The room's host.
    /// @return createdAt Block timestamp of createRoom.
    /// @return state Its state.
    /// @return potionCount Potions brewed so far.
    /// @return stonesOpened Bit mask of the opened stones.
    /// @return won Whether every stone is open.
    function roomInfo(
        uint256 roomId
    )
        external
        view
        returns (address host, uint40 createdAt, uint8 state, uint16 potionCount, uint8 stonesOpened, bool won);
}

/// @title Mushy skins
/// @author The Blind Brew authors (z-korp)
/// @notice ERC-721 reward of Blind Brew: one token per player of a room won on chain, each wearing a
/// mushroom skin drawn at random by the FHEVM.
/// @dev A room is won once BlindBrewGrimoire recorded its three stones (RoomWon), each from a potion
/// whose effect was proven with a KMS signature: the win itself is on chain. That room's host mints
/// one token per winner with mintSkin, if the owner made it a minter: the game relays (each hosts
/// its own rooms and pays the gas), so a wallet that plays rooms by script cannot farm skins. The skin is drawn
/// there from Zama's encrypted randomness, so neither the relay nor the player can pick it, and
/// made publicly decryptable at once; revealSkin then publishes the clear value, checked against
/// the KMS signatures with FHE.checkSignatures, so anyone can verify the draw.
///
/// Skin ids index the game's skin list (shared/skins.js). The owner can grow skinCount when new
/// skins ship; a token keeps the skin drawn among the skins that existed when it was minted.
contract MushySkins is ERC721Enumerable, Ownable, ZamaEthereumConfig {
    /// @notice At most this many tokens per won room (the relay's room size).
    uint8 public constant MAX_WINNERS_PER_ROOM = 8;

    /// @notice One token: its room, its encrypted draw and, once revealed, its skin.
    struct Skin {
        uint256 roomId;
        euint16 draw; // skin id, encrypted, publicly decryptable since mintSkin
        uint8 skinCount; // skins it was drawn among
        bool revealed;
        uint8 skin; // the drawn skin id, once revealSkin checked its proof
    }

    /// @notice The game contract whose won rooms earn skins.
    IBlindBrewRooms public immutable GRIMOIRE;
    /// @notice How many skins a draw picks from (ids 0 to skinCount - 1).
    uint8 public skinCount;
    /// @notice Where the skin pictures live: a token's image is imageBaseURI + skin id + ".webp"
    /// ("unrevealed.webp" until revealSkin), e.g. the game's public/models/skins/nft/ folder.
    string public imageBaseURI;
    /// @notice Tokens minted so far; token ids run from 1 to minted.
    uint256 public minted;

    mapping(uint256 tokenId => Skin skin) private _skins;
    /// @notice Wallets allowed to mint the rewards of the rooms they host (the game relays).
    mapping(address relay => bool allowed) public minters;
    /// @notice Tokens minted for each room.
    mapping(uint256 roomId => uint8 count) public winnersOf;
    /// @notice Whether a winner already got a room's token.
    mapping(uint256 roomId => mapping(address winner => bool done)) public rewarded;

    /// @notice A token was minted for a won room; its skin is the clear value of drawHandle.
    /// @param tokenId The token.
    /// @param roomId The won room.
    /// @param to The winner.
    /// @param drawHandle The publicly decryptable handle of the drawn skin id.
    event SkinDrawn(uint256 indexed tokenId, uint256 indexed roomId, address indexed to, bytes32 drawHandle);

    /// @notice A token's draw was decrypted and its KMS proof checked.
    /// @param tokenId The token.
    /// @param skin The skin id.
    event SkinRevealed(uint256 indexed tokenId, uint8 skin);

    /// @notice A relay wallet was allowed or no longer allowed to mint.
    /// @param relay The wallet.
    /// @param allowed Whether it may mint.
    event MinterSet(address indexed relay, bool allowed);

    /// @notice The skin list grew.
    /// @param skinCount The new number of skins.
    event SkinCountChanged(uint8 skinCount);

    /// @notice The skin pictures moved.
    /// @param imageBaseURI The new base URI.
    event ImageBaseURIChanged(string imageBaseURI);

    /// @notice The caller is not a minter (setMinter).
    error NotMinter();
    /// @notice Only the won room's host may mint its rewards.
    error NotRoomHost();
    /// @notice The room is not won on chain.
    error RoomNotWon();
    /// @notice This winner already got the room's token.
    error AlreadyRewarded();
    /// @notice The room already gave MAX_WINNERS_PER_ROOM tokens.
    error RoomFull();
    /// @notice A skin count must be at least 1 and never shrink.
    error InvalidSkinCount();
    /// @notice The token does not exist.
    error UnknownToken();
    /// @notice The token's skin is already revealed.
    error AlreadyRevealed();

    /// @notice Deploy against the game contract.
    /// @param grimoire_ BlindBrewGrimoire's address.
    /// @param skinCount_ How many skins the game has (shared/skins.js SKINS.length).
    /// @param minters_ The relay wallets allowed to mint from the start.
    /// @param imageBaseURI_ Where the skin pictures live (see imageBaseURI).
    constructor(
        address grimoire_,
        uint8 skinCount_,
        address[] memory minters_,
        string memory imageBaseURI_
    ) ERC721("Blind Brew Mushy Skins", "MUSHY") Ownable(msg.sender) {
        if (skinCount_ == 0) revert InvalidSkinCount();
        GRIMOIRE = IBlindBrewRooms(grimoire_);
        skinCount = skinCount_;
        imageBaseURI = imageBaseURI_;
        for (uint256 i = 0; i < minters_.length; i++) _setMinter(minters_[i], true);
    }

    /// @notice Mint one token for a winner of a room won on chain, its skin drawn in encrypted form.
    /// @param roomId The won room.
    /// @param to The winner's wallet.
    /// @return tokenId The new token.
    function mintSkin(uint256 roomId, address to) external returns (uint256 tokenId) {
        if (!minters[msg.sender]) revert NotMinter();
        (address host, , , , , bool won) = GRIMOIRE.roomInfo(roomId);
        if (msg.sender != host) revert NotRoomHost();
        if (!won) revert RoomNotWon();
        if (rewarded[roomId][to]) revert AlreadyRewarded();
        if (winnersOf[roomId] >= MAX_WINNERS_PER_ROOM) revert RoomFull();
        rewarded[roomId][to] = true;
        winnersOf[roomId]++;

        uint8 count = skinCount;
        // randEuint16(bound) needs a power of two; otherwise reduce a full draw (bias < count / 65536)
        euint16 draw = (count & (count - 1)) == 0 ? FHE.randEuint16(count) : FHE.rem(FHE.randEuint16(), count);
        FHE.allowThis(draw);
        FHE.makePubliclyDecryptable(draw);

        tokenId = ++minted;
        _skins[tokenId] = Skin({roomId: roomId, draw: draw, skinCount: count, revealed: false, skin: 0});
        _mint(to, tokenId);
        emit SkinDrawn(tokenId, roomId, to, euint16.unwrap(draw));
    }

    /// @notice Publish a token's skin. Permissionless: the KMS proof is what is trusted.
    /// @param tokenId The token.
    /// @param abiEncodedCleartexts The relayer's publicDecrypt([drawHandle]) cleartext (one uint16).
    /// @param decryptionProof The KMS signatures over it.
    function revealSkin(uint256 tokenId, bytes calldata abiEncodedCleartexts, bytes calldata decryptionProof) external {
        Skin storage s = _skins[tokenId];
        if (s.roomId == 0) revert UnknownToken();
        if (s.revealed) revert AlreadyRevealed();
        uint16 skin = abi.decode(abiEncodedCleartexts, (uint16));
        s.revealed = true;
        s.skin = uint8(skin); // < skinCount <= 255 for a value the proof covers
        // Checked last (checks-effects-interactions): a bad proof reverts the whole call
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint16.unwrap(s.draw);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);
        emit SkinRevealed(tokenId, s.skin);
    }

    /// @notice Allow a relay wallet to mint the rewards of the rooms it hosts, or stop it.
    /// @param relay The wallet.
    /// @param allowed Whether it may mint.
    function setMinter(address relay, bool allowed) external onlyOwner {
        _setMinter(relay, allowed);
    }

    /// @notice Grow the skin list, when the game ships new skins. Earlier tokens keep their skin.
    /// @param count The new number of skins.
    function setSkinCount(uint8 count) external onlyOwner {
        if (count < skinCount) revert InvalidSkinCount();
        skinCount = count;
        emit SkinCountChanged(count);
    }

    /// @notice Move the skin pictures (a new host, a new folder). Every token's image follows.
    /// @param base The new base URI, ending with "/".
    function setImageBaseURI(string calldata base) external onlyOwner {
        imageBaseURI = base;
        emit ImageBaseURIChanged(base);
    }

    /// @notice A token's public state.
    /// @param tokenId The token.
    /// @return roomId The won room it rewards.
    /// @return drawHandle The handle of its encrypted draw.
    /// @return drawnAmong How many skins it was drawn among.
    /// @return revealed Whether revealSkin published its skin.
    /// @return skin Its skin id, once revealed.
    function skinInfo(
        uint256 tokenId
    ) external view returns (uint256 roomId, bytes32 drawHandle, uint8 drawnAmong, bool revealed, uint8 skin) {
        Skin storage s = _skins[tokenId];
        if (s.roomId == 0) revert UnknownToken();
        return (s.roomId, euint16.unwrap(s.draw), s.skinCount, s.revealed, s.skin);
    }

    /// @notice The revealed skins a wallet holds, as a bit mask (bit i: it owns skin i).
    /// @param owner The wallet.
    /// @return mask One bit per owned skin id.
    function ownedSkins(address owner) external view returns (uint256 mask) {
        uint256 n = balanceOf(owner);
        for (uint256 i = 0; i < n; i++) {
            Skin storage s = _skins[tokenOfOwnerByIndex(owner, i)];
            if (s.revealed) mask |= uint256(1) << s.skin;
        }
    }

    /// @notice On-chain metadata: the token's skin id, its picture and its room, or "unrevealed".
    /// @param tokenId The token.
    /// @return uri A data: URI holding the JSON metadata.
    function tokenURI(uint256 tokenId) public view override returns (string memory uri) {
        _requireOwned(tokenId);
        Skin storage s = _skins[tokenId];
        string memory skin = s.revealed ? Strings.toString(s.skin) : "unrevealed";
        // JSON reads best in single-quoted literals
        // solhint-disable quotes, gas-small-strings
        bytes memory json = abi.encodePacked(
            '{"name":"Mushy skin #',
            Strings.toString(tokenId),
            '","description":"A mushroom skin won in Blind Brew, drawn by FHEVM encrypted randomness.",',
            '"image":"',
            imageBaseURI,
            skin,
            '.webp","attributes":[{"trait_type":"skin","value":"',
            skin,
            '"},{"trait_type":"room","value":"',
            Strings.toString(s.roomId),
            '"}]}'
        );
        // solhint-enable quotes, gas-small-strings
        return string.concat("data:application/json;base64,", Base64.encode(json));
    }

    /// @notice Record a minter and emit MinterSet.
    /// @param relay The wallet.
    /// @param allowed Whether it may mint.
    function _setMinter(address relay, bool allowed) private {
        minters[relay] = allowed;
        emit MinterSet(relay, allowed);
    }

    /// @notice ERC-165 support, as ERC721Enumerable declares it.
    /// @param interfaceId The interface.
    /// @return supported Whether it is supported.
    function supportsInterface(bytes4 interfaceId) public view override(ERC721Enumerable) returns (bool supported) {
        return super.supportsInterface(interfaceId);
    }
}
