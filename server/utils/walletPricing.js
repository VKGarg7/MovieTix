import SubProfile from '../models/SubProfile.js';
import AppError from './AppError.js';

export const debitWalletAtomic = async (subProfileId, amount) => {
    const updated = await SubProfile.findOneAndUpdate(
        { _id: subProfileId, isFrozen: false, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } },
        { new: true }
    );
    if (!updated) {
        throw new AppError('Insufficient wallet balance or wallet is frozen', 409, 'WALLET_INSUFFICIENT');
    }
    return updated;
};

export const refundWalletAtomic = async (subProfileId, amount) => {
    if (!subProfileId || !amount) return;
    await SubProfile.updateOne(
        { _id: subProfileId },
        { $inc: { walletBalance: amount } }
    );
};
