// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

/// @title Test double of BlindBrewGrimoire's roomInfo
/// @author The Blind Brew authors (z-korp)
/// @notice Lets MushySkins tests set a room's host and win without playing a whole round.
contract MockRooms {
    /// @notice A room's host and whether it was won.
    struct Room {
        address host;
        bool won;
    }

    mapping(uint256 roomId => Room room) private _rooms;

    /// @notice Set a room.
    /// @param roomId The room.
    /// @param host Its host.
    /// @param won Whether it is won.
    function setRoom(uint256 roomId, address host, bool won) external {
        _rooms[roomId] = Room(host, won);
    }

    /// @notice Same shape as BlindBrewGrimoire.roomInfo.
    /// @param roomId The room.
    /// @return host The room's host.
    /// @return createdAt Always 0.
    /// @return state Always 1 (Active).
    /// @return potionCount Always 0.
    /// @return stonesOpened 7 once won.
    /// @return won Whether it is won.
    function roomInfo(
        uint256 roomId
    )
        external
        view
        returns (address host, uint40 createdAt, uint8 state, uint16 potionCount, uint8 stonesOpened, bool won)
    {
        Room storage r = _rooms[roomId];
        return (r.host, 0, 1, 0, r.won ? 7 : 0, r.won);
    }
}
