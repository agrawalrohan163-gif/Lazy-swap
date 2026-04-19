// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract EscrowVault is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public platformFeeBps;
    address public feeRecipient;

    struct Swap {
        bytes32 swapId;
        address depositor;
        address token;
        uint256 amount;
        uint256 expiresAt;
        bool settled;
    }

    mapping(bytes32 => Swap) public swaps;

    event Deposited(bytes32 indexed swapId, address indexed token, uint256 amount, uint256 expiresAt);
    event Executed(bytes32 indexed swapId, address indexed to, uint256 netAmount, uint256 fee);
    event Refunded(bytes32 indexed swapId, address indexed to, uint256 amount);

    constructor(uint256 _feeBps, address _feeRecipient) Ownable(msg.sender) {
        platformFeeBps = _feeBps;
        feeRecipient = _feeRecipient;
    }

    function depositNative(bytes32 swapId, uint256 ttlSeconds) external payable nonReentrant {
        require(msg.value > 0, "Zero deposit");
        require(swaps[swapId].swapId == bytes32(0), "Swap ID exists");
        swaps[swapId] = Swap(swapId, msg.sender, address(0), msg.value, block.timestamp + ttlSeconds, false);
        emit Deposited(swapId, address(0), msg.value, block.timestamp + ttlSeconds);
    }

    function depositERC20(bytes32 swapId, address token, uint256 amount, uint256 ttlSeconds) external nonReentrant {
        require(amount > 0, "Zero deposit");
        require(swaps[swapId].swapId == bytes32(0), "Swap ID exists");
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        swaps[swapId] = Swap(swapId, msg.sender, token, amount, block.timestamp + ttlSeconds, false);
        emit Deposited(swapId, token, amount, block.timestamp + ttlSeconds);
    }

    function execute(bytes32 swapId, address to) external onlyOwner nonReentrant {
        Swap storage s = swaps[swapId];
        require(!s.settled, "Already settled");
        require(block.timestamp <= s.expiresAt, "Expired");
        s.settled = true;
        uint256 fee = (s.amount * platformFeeBps) / 10000;
        uint256 net = s.amount - fee;
        if (s.token == address(0)) {
            (bool ok1, ) = feeRecipient.call{value: fee}("");
            require(ok1, "Fee transfer failed");
            (bool ok2, ) = to.call{value: net}("");
            require(ok2, "Execute transfer failed");
        } else {
            IERC20(s.token).safeTransfer(feeRecipient, fee);
            IERC20(s.token).safeTransfer(to, net);
        }
        emit Executed(swapId, to, net, fee);
    }

    function refund(bytes32 swapId) external nonReentrant {
        Swap storage s = swaps[swapId];
        require(!s.settled, "Already settled");
        require(msg.sender == owner() || block.timestamp > s.expiresAt, "Not authorised");
        s.settled = true;
        if (s.token == address(0)) {
            (bool ok, ) = s.depositor.call{value: s.amount}("");
            require(ok, "Refund failed");
        } else {
            IERC20(s.token).safeTransfer(s.depositor, s.amount);
        }
        emit Refunded(swapId, s.depositor, s.amount);
    }

    function updateFee(uint256 newBps, address newRecipient) external onlyOwner {
        require(newBps <= 200, "Max 2%");
        platformFeeBps = newBps;
        feeRecipient = newRecipient;
    }
}
