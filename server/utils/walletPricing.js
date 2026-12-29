import SubProfile from '../models/SubProfile.js';
import AppError from './AppError.js';

export const getCurrentSpendPeriod = (date = new Date()) =>
    `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

export const debitWalletAtomic = async (subProfileId, amount) => {
    const roundedAmount = Math.round((amount + Number.EPSILON) * 100) / 100;
    const period = getCurrentSpendPeriod();
    const spentThisPeriod = {
        $cond: [
            { $eq: ['$monthlySpendPeriod', period] },
            { $ifNull: ['$monthlySpendAmount', 0] },
            0,
        ],
    };
    const updated = await SubProfile.findOneAndUpdate(
        {
            _id: subProfileId,
            isFrozen: false,
            walletBalance: { $gte: roundedAmount },
            $expr: {
                $or: [
                    { $eq: [{ $ifNull: ['$monthlySpendLimit', null] }, null] },
                    {
                        $lte: [
                            { $add: [spentThisPeriod, roundedAmount] },
                            '$monthlySpendLimit',
                        ],
                    },
                ],
            },
        },
        [{
            $set: {
                walletBalance: { $subtract: ['$walletBalance', roundedAmount] },
                monthlySpendAmount: { $add: [spentThisPeriod, roundedAmount] },
                monthlySpendPeriod: period,
            },
        }],
        { new: true }
    );
    if (!updated) {
        const profile = await SubProfile.findById(subProfileId)
            .select('isFrozen walletBalance monthlySpendLimit monthlySpendAmount monthlySpendPeriod')
            .lean();
        if (profile && !profile.isFrozen && profile.walletBalance >= roundedAmount
            && profile.monthlySpendLimit !== null && profile.monthlySpendLimit !== undefined) {
            const spent = profile.monthlySpendPeriod === period ? profile.monthlySpendAmount : 0;
            if (spent + roundedAmount > profile.monthlySpendLimit) {
                throw new AppError('This booking exceeds the profile’s monthly wallet allowance', 409, 'WALLET_ALLOWANCE_EXCEEDED');
            }
        }
        throw new AppError('Insufficient wallet balance or wallet is frozen', 409, 'WALLET_INSUFFICIENT');
    }
    return updated;
};

export const refundWalletAtomic = async (subProfileId, amount) => {
    if (!subProfileId || !amount) return;
    const roundedAmount = Math.round((amount + Number.EPSILON) * 100) / 100;
    const period = getCurrentSpendPeriod();
    await SubProfile.updateOne(
        { _id: subProfileId },
        [{
            $set: {
                walletBalance: { $add: ['$walletBalance', roundedAmount] },
                monthlySpendAmount: {
                    $cond: [
                        { $eq: ['$monthlySpendPeriod', period] },
                        {
                            $max: [
                                0,
                                { $subtract: [{ $ifNull: ['$monthlySpendAmount', 0] }, roundedAmount] },
                            ],
                        },
                        { $ifNull: ['$monthlySpendAmount', 0] },
                    ],
                },
            },
        }]
    );
};
