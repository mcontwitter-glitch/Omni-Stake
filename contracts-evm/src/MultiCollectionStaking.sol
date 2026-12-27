// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MultiCollectionStaking
/// @notice Multi-tenant ERC-721 -> ERC-20 staking singleton. Any founder can open a pool in one
///         transaction (no bytecode deployment). Rewards accrue per second, per NFT, scaled by a
///         per-token multiplier (1:1s / rare traits). A flat platform fee per NFT, capped per tx,
///         is routed to the platform treasury.
/// @dev    Accounting uses a per-pool accumulator ("reward per 1.0x NFT") so founders can change the
///         emission rate at any time without unfair retroactive effects.
contract MultiCollectionStaking is ReentrancyGuard, IERC721Receiver {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ constants
    uint256 public constant BPS = 10_000; // 1.0x
    uint256 public constant MAX_MULTIPLIER_BPS = 100_000; // 10.0x
    uint256 public constant MAX_LOCKUP_SECONDS = 365 days;
    uint256 public constant MAX_BATCH = 100;
    uint256 public constant MAX_FEE_PER_NFT_WEI = 0.01 ether; // hard ceiling the platform can never exceed
    uint256 private constant PRECISION = 1e18;

    // ------------------------------------------------------------------ types
    struct Pool {
        address nftCollection;
        address rewardToken;
        address admin;
        bool paused;
        uint64 lockupSeconds;
        uint64 lastUpdate;
        uint256 dailyEmissionPerNft; // reward-token units per 1.0x NFT per day
        uint256 rewardBalance; // funded rewards not yet paid out
        uint256 accRewardPerUnit; // scaled by PRECISION, per 1.0x NFT
        uint256 totalStaked;
        uint256 totalWeight; // sum of multiplier bps of staked NFTs
    }

    struct StakeInfo {
        address owner;
        uint64 stakedAt;
        uint32 weightBps; // multiplier captured at stake / last settle
        uint256 rewardDebt; // weightBps * acc at last settle (scaled)
    }

    // ------------------------------------------------------------------ storage
    address public platformOwner;
    address public platformTreasury;
    uint256 public feePerNftWei;
    uint256 public maxFeePerTxWei;
    uint256 public poolCount;

    mapping(uint256 => Pool) internal _pools;
    mapping(uint256 => mapping(uint256 => StakeInfo)) public stakes; // poolId => tokenId => info
    mapping(uint256 => mapping(uint256 => uint32)) internal _multiplierBps; // 0 => default 1.0x
    mapping(uint256 => mapping(address => uint256)) public unclaimed; // settled-but-unpaid rewards
    mapping(uint256 => mapping(address => uint256[])) internal _userTokens;
    mapping(uint256 => mapping(uint256 => uint256)) internal _userTokenIndex; // index + 1

    // ------------------------------------------------------------------ events
    event PoolCreated(uint256 indexed poolId, address indexed admin, address indexed nftCollection, address rewardToken, uint256 dailyEmissionPerNft, uint64 lockupSeconds);
    event RewardsFunded(uint256 indexed poolId, address indexed from, uint256 amount);
    event RewardsWithdrawn(uint256 indexed poolId, address indexed to, uint256 amount);
    event Staked(uint256 indexed poolId, address indexed user, uint256[] tokenIds);
    event Unstaked(uint256 indexed poolId, address indexed user, uint256[] tokenIds);
    event EmergencyUnstaked(uint256 indexed poolId, address indexed user, uint256[] tokenIds, uint256 forfeited);
    event Claimed(uint256 indexed poolId, address indexed user, uint256 paid, uint256 stillOwed);
    event DailyEmissionSet(uint256 indexed poolId, uint256 dailyEmissionPerNft);
    event LockupSet(uint256 indexed poolId, uint64 lockupSeconds);
    event PausedSet(uint256 indexed poolId, bool paused);
    event MultipliersSet(uint256 indexed poolId, uint256[] tokenIds, uint32[] bps);
    event PoolAdminTransferred(uint256 indexed poolId, address indexed from, address indexed to);
    event PlatformFeesSet(uint256 feePerNftWei, uint256 maxFeePerTxWei);
    event PlatformTreasurySet(address treasury);
    event PlatformOwnerTransferred(address indexed from, address indexed to);
    event FeePaid(uint256 indexed poolId, address indexed payer, uint256 amount);

    // ------------------------------------------------------------------ errors
    error NotPlatformOwner();
    error NotPoolAdmin();
    error PoolNotFound();
    error PoolPaused();
    error ZeroAddress();
    error EmptyBatch();
    error BatchTooLarge();
    error NotTokenOwner(uint256 tokenId);
    error NotStaker(uint256 tokenId);
    error StillLocked(uint256 tokenId, uint256 unlockAt);
    error InsufficientFee(uint256 required, uint256 sent);
    error MultiplierOutOfRange(uint32 bps);
    error LockupTooLong();
    error FeeTooHigh();
    error AmountExceedsBalance();
    error LengthMismatch();
    error FeeTransferFailed();
    error DirectTransferNotAllowed();

    modifier onlyPlatformOwner() {
        if (msg.sender != platformOwner) revert NotPlatformOwner();
        _;
    }

    modifier onlyPoolAdmin(uint256 poolId) {
        if (_pools[poolId].nftCollection == address(0)) revert PoolNotFound();
        if (msg.sender != _pools[poolId].admin) revert NotPoolAdmin();
        _;
    }

    modifier poolExists(uint256 poolId) {
        if (_pools[poolId].nftCollection == address(0)) revert PoolNotFound();
        _;
    }

    constructor(address _owner, address _treasury, uint256 _feePerNftWei, uint256 _maxFeePerTxWei) {
        if (_owner == address(0) || _treasury == address(0)) revert ZeroAddress();
        if (_feePerNftWei > MAX_FEE_PER_NFT_WEI) revert FeeTooHigh();
        platformOwner = _owner;
        platformTreasury = _treasury;
        feePerNftWei = _feePerNftWei;
        maxFeePerTxWei = _maxFeePerTxWei;
        emit PlatformOwnerTransferred(address(0), _owner);
        emit PlatformTreasurySet(_treasury);
        emit PlatformFeesSet(_feePerNftWei, _maxFeePerTxWei);
    }

    // ================================================================== pool lifecycle

    /// @notice Open a new staking pool. Caller becomes the pool admin.
    function createPool(address nftCollection, address rewardToken, uint256 dailyEmissionPerNft, uint64 lockupSeconds)
        external
        returns (uint256 poolId)
    {
        if (nftCollection == address(0) || rewardToken == address(0)) revert ZeroAddress();
        if (lockupSeconds > MAX_LOCKUP_SECONDS) revert LockupTooLong();
        poolId = ++poolCount;
        Pool storage p = _pools[poolId];
        p.nftCollection = nftCollection;
        p.rewardToken = rewardToken;
        p.admin = msg.sender;
        p.dailyEmissionPerNft = dailyEmissionPerNft;
        p.lockupSeconds = lockupSeconds;
        p.lastUpdate = uint64(block.timestamp);
        emit PoolCreated(poolId, msg.sender, nftCollection, rewardToken, dailyEmissionPerNft, lockupSeconds);
    }

    /// @notice Anyone may top up a pool's reward vault. Fee-on-transfer tokens are measured by balance delta.
    function fundRewards(uint256 poolId, uint256 amount) external nonReentrant poolExists(poolId) {
        Pool storage p = _pools[poolId];
        IERC20 token = IERC20(p.rewardToken);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - before;
        p.rewardBalance += received;
        emit RewardsFunded(poolId, msg.sender, received);
    }

    // ================================================================== staking

    function batchStake(uint256 poolId, uint256[] calldata tokenIds) external payable nonReentrant poolExists(poolId) {
        Pool storage p = _pools[poolId];
        if (p.paused) revert PoolPaused();
        uint256 n = _checkBatch(tokenIds);
        _collectFee(poolId, n);
        _updatePool(p);
        IERC721 nft = IERC721(p.nftCollection);
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            if (nft.ownerOf(id) != msg.sender) revert NotTokenOwner(id);
            uint32 w = _weightOf(poolId, id);
            stakes[poolId][id] = StakeInfo({
                owner: msg.sender,
                stakedAt: uint64(block.timestamp),
                weightBps: w,
                rewardDebt: uint256(w) * p.accRewardPerUnit
            });
            p.totalWeight += w;
            _addUserToken(poolId, msg.sender, id);
            nft.transferFrom(msg.sender, address(this), id);
        }
        p.totalStaked += n;
        emit Staked(poolId, msg.sender, tokenIds);
    }

    function batchUnstake(uint256 poolId, uint256[] calldata tokenIds) external payable nonReentrant poolExists(poolId) {
        Pool storage p = _pools[poolId];
        uint256 n = _checkBatch(tokenIds);
        _collectFee(poolId, n);
        _updatePool(p);
        uint256 owed;
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            StakeInfo storage s = stakes[poolId][id];
            if (s.owner != msg.sender) revert NotStaker(id);
            uint256 unlockAt = uint256(s.stakedAt) + p.lockupSeconds;
            if (!p.paused && block.timestamp < unlockAt) revert StillLocked(id, unlockAt);
            owed += _pendingScaled(p, s);
            p.totalWeight -= s.weightBps;
            _removeUserToken(poolId, msg.sender, id);
            delete stakes[poolId][id];
        }
        p.totalStaked -= n;
        unclaimed[poolId][msg.sender] += owed / (BPS * PRECISION);
        _payout(poolId, p, msg.sender);
        IERC721 nft = IERC721(p.nftCollection);
        for (uint256 i; i < n; ++i) {
            nft.transferFrom(address(this), msg.sender, tokenIds[i]);
        }
        emit Unstaked(poolId, msg.sender, tokenIds);
    }

    /// @notice Claim accrued rewards for the given staked tokens (plus any previously settled balance).
    function claimRewards(uint256 poolId, uint256[] calldata tokenIds) external payable nonReentrant poolExists(poolId) {
        Pool storage p = _pools[poolId];
        uint256 n = tokenIds.length;
        if (n > MAX_BATCH) revert BatchTooLarge();
        _collectFee(poolId, n == 0 ? 1 : n);
        _updatePool(p);
        uint256 owed;
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            StakeInfo storage s = stakes[poolId][id];
            if (s.owner != msg.sender) revert NotStaker(id);
            owed += _pendingScaled(p, s);
            s.rewardDebt = uint256(s.weightBps) * p.accRewardPerUnit;
        }
        unclaimed[poolId][msg.sender] += owed / (BPS * PRECISION);
        _payout(poolId, p, msg.sender);
    }

    /// @notice Always-available exit hatch. Returns NFTs with no fee and forfeits their unsettled rewards.
    ///         Lockup is bypassed when the pool is paused or its reward vault is empty, so holders can
    ///         never have NFTs trapped by an abandoned pool.
    function emergencyUnstake(uint256 poolId, uint256[] calldata tokenIds) external nonReentrant poolExists(poolId) {
        Pool storage p = _pools[poolId];
        uint256 n = _checkBatch(tokenIds);
        _updatePool(p);
        bool bypassLock = p.paused || p.rewardBalance == 0;
        uint256 forfeited;
        for (uint256 i; i < n; ++i) {
            uint256 id = tokenIds[i];
            StakeInfo storage s = stakes[poolId][id];
            if (s.owner != msg.sender) revert NotStaker(id);
            uint256 unlockAt = uint256(s.stakedAt) + p.lockupSeconds;
            if (!bypassLock && block.timestamp < unlockAt) revert StillLocked(id, unlockAt);
            forfeited += _pendingScaled(p, s);
            p.totalWeight -= s.weightBps;
            _removeUserToken(poolId, msg.sender, id);
            delete stakes[poolId][id];
        }
        p.totalStaked -= n;
        IERC721 nft = IERC721(p.nftCollection);
        for (uint256 i; i < n; ++i) {
            nft.transferFrom(address(this), msg.sender, tokenIds[i]);
        }
        emit EmergencyUnstaked(poolId, msg.sender, tokenIds, forfeited / (BPS * PRECISION));
    }

    // ================================================================== founder admin

    function setDailyEmission(uint256 poolId, uint256 dailyEmissionPerNft) external onlyPoolAdmin(poolId) {
        Pool storage p = _pools[poolId];
        _updatePool(p);
        p.dailyEmissionPerNft = dailyEmissionPerNft;
        emit DailyEmissionSet(poolId, dailyEmissionPerNft);
    }

    /// @notice Batch-set multipliers (bps). 0 resets to 1.0x. Staked tokens are settled first.
    function setTokenMultipliers(uint256 poolId, uint256[] calldata tokenIds, uint32[] calldata bps)
        external
        onlyPoolAdmin(poolId)
    {
        if (tokenIds.length != bps.length) revert LengthMismatch();
        if (tokenIds.length > 500) revert BatchTooLarge();
        Pool storage p = _pools[poolId];
        _updatePool(p);
        for (uint256 i; i < tokenIds.length; ++i) {
            uint32 m = bps[i];
            if (m != 0 && (m < 1_000 || m > MAX_MULTIPLIER_BPS)) revert MultiplierOutOfRange(m);
            uint256 id = tokenIds[i];
            _multiplierBps[poolId][id] = m;
            StakeInfo storage s = stakes[poolId][id];
            if (s.owner != address(0)) {
                uint256 owed = _pendingScaled(p, s);
                unclaimed[poolId][s.owner] += owed / (BPS * PRECISION);
                uint32 w = m == 0 ? uint32(BPS) : m;
                p.totalWeight = p.totalWeight - s.weightBps + w;
                s.weightBps = w;
                s.rewardDebt = uint256(w) * p.accRewardPerUnit;
            }
        }
        emit MultipliersSet(poolId, tokenIds, bps);
    }

    function setLockup(uint256 poolId, uint64 lockupSeconds) external onlyPoolAdmin(poolId) {
        if (lockupSeconds > MAX_LOCKUP_SECONDS) revert LockupTooLong();
        _pools[poolId].lockupSeconds = lockupSeconds;
        emit LockupSet(poolId, lockupSeconds);
    }

    /// @notice Pausing blocks new stakes, freezes emissions and lifts lockups.
    function setPaused(uint256 poolId, bool paused) external onlyPoolAdmin(poolId) {
        Pool storage p = _pools[poolId];
        _updatePool(p);
        p.paused = paused;
        emit PausedSet(poolId, paused);
    }

    function withdrawUnusedRewards(uint256 poolId, uint256 amount, address to) external nonReentrant onlyPoolAdmin(poolId) {
        if (to == address(0)) revert ZeroAddress();
        Pool storage p = _pools[poolId];
        if (amount > p.rewardBalance) revert AmountExceedsBalance();
        p.rewardBalance -= amount;
        IERC20(p.rewardToken).safeTransfer(to, amount);
        emit RewardsWithdrawn(poolId, to, amount);
    }

    function transferPoolAdmin(uint256 poolId, address newAdmin) external onlyPoolAdmin(poolId) {
        if (newAdmin == address(0)) revert ZeroAddress();
        emit PoolAdminTransferred(poolId, _pools[poolId].admin, newAdmin);
        _pools[poolId].admin = newAdmin;
    }

    // ================================================================== platform admin

    function setPlatformFees(uint256 _feePerNftWei, uint256 _maxFeePerTxWei) external onlyPlatformOwner {
        if (_feePerNftWei > MAX_FEE_PER_NFT_WEI) revert FeeTooHigh();
        feePerNftWei = _feePerNftWei;
        maxFeePerTxWei = _maxFeePerTxWei;
        emit PlatformFeesSet(_feePerNftWei, _maxFeePerTxWei);
    }

    function setPlatformTreasury(address treasury) external onlyPlatformOwner {
        if (treasury == address(0)) revert ZeroAddress();
        platformTreasury = treasury;
        emit PlatformTreasurySet(treasury);
    }

    function transferPlatformOwner(address newOwner) external onlyPlatformOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit PlatformOwnerTransferred(platformOwner, newOwner);
        platformOwner = newOwner;
    }

    // ================================================================== views

    function getPool(uint256 poolId) external view returns (Pool memory) {
        return _pools[poolId];
    }

    /// @notice Fee in wei for an action touching n NFTs: min(n * feePerNft, maxFeePerTx).
    function quoteFee(uint256 n) public view returns (uint256) {
        uint256 fee = n * feePerNftWei;
        return fee > maxFeePerTxWei ? maxFeePerTxWei : fee;
    }

    function multiplierOf(uint256 poolId, uint256 tokenId) external view returns (uint32) {
        return _weightOf(poolId, tokenId);
    }

    function pendingRewards(uint256 poolId, uint256[] calldata tokenIds)
        external
        view
        returns (uint256 total, uint256[] memory perToken)
    {
        Pool storage p = _pools[poolId];
        uint256 acc = _currentAcc(p);
        perToken = new uint256[](tokenIds.length);
        for (uint256 i; i < tokenIds.length; ++i) {
            StakeInfo storage s = stakes[poolId][tokenIds[i]];
            if (s.owner == address(0)) continue;
            uint256 v = (uint256(s.weightBps) * acc - s.rewardDebt) / (BPS * PRECISION);
            perToken[i] = v;
            total += v;
        }
    }

    function stakedTokensOf(uint256 poolId, address user) external view returns (uint256[] memory) {
        return _userTokens[poolId][user];
    }

    // ================================================================== ERC721 receiver

    /// @dev Only accept safe transfers initiated by this contract; direct sends would be untracked.
    function onERC721Received(address operator, address, uint256, bytes calldata) external view returns (bytes4) {
        if (operator != address(this)) revert DirectTransferNotAllowed();
        return IERC721Receiver.onERC721Received.selector;
    }

    // ================================================================== internals

    function _checkBatch(uint256[] calldata tokenIds) internal pure returns (uint256 n) {
        n = tokenIds.length;
        if (n == 0) revert EmptyBatch();
        if (n > MAX_BATCH) revert BatchTooLarge();
    }

    function _weightOf(uint256 poolId, uint256 tokenId) internal view returns (uint32) {
        uint32 m = _multiplierBps[poolId][tokenId];
        return m == 0 ? uint32(BPS) : m;
    }

    function _currentAcc(Pool storage p) internal view returns (uint256) {
        if (p.paused || block.timestamp <= p.lastUpdate) return p.accRewardPerUnit;
        uint256 elapsed = block.timestamp - p.lastUpdate;
        return p.accRewardPerUnit + (elapsed * p.dailyEmissionPerNft * PRECISION) / 1 days;
    }

    function _updatePool(Pool storage p) internal {
        p.accRewardPerUnit = _currentAcc(p);
        p.lastUpdate = uint64(block.timestamp);
    }

    function _pendingScaled(Pool storage p, StakeInfo storage s) internal view returns (uint256) {
        return uint256(s.weightBps) * p.accRewardPerUnit - s.rewardDebt;
    }

    function _payout(uint256 poolId, Pool storage p, address user) internal {
        uint256 owed = unclaimed[poolId][user];
        if (owed == 0) return;
        uint256 pay = owed > p.rewardBalance ? p.rewardBalance : owed;
        unclaimed[poolId][user] = owed - pay;
        if (pay > 0) {
            p.rewardBalance -= pay;
            IERC20(p.rewardToken).safeTransfer(user, pay);
        }
        emit Claimed(poolId, user, pay, owed - pay);
    }

    function _collectFee(uint256 poolId, uint256 n) internal {
        uint256 fee = quoteFee(n);
        if (msg.value < fee) revert InsufficientFee(fee, msg.value);
        if (fee > 0) {
            (bool ok,) = platformTreasury.call{value: fee}("");
            if (!ok) revert FeeTransferFailed();
            emit FeePaid(poolId, msg.sender, fee);
        }
        uint256 refund = msg.value - fee;
        if (refund > 0) {
            (bool ok2,) = msg.sender.call{value: refund}("");
            if (!ok2) revert FeeTransferFailed();
        }
    }

    function _addUserToken(uint256 poolId, address user, uint256 id) internal {
        _userTokens[poolId][user].push(id);
        _userTokenIndex[poolId][id] = _userTokens[poolId][user].length;
    }

    function _removeUserToken(uint256 poolId, address user, uint256 id) internal {
        uint256[] storage arr = _userTokens[poolId][user];
        uint256 idx = _userTokenIndex[poolId][id] - 1;
        uint256 last = arr[arr.length - 1];
        arr[idx] = last;
        _userTokenIndex[poolId][last] = idx + 1;
        arr.pop();
        delete _userTokenIndex[poolId][id];
    }
}
