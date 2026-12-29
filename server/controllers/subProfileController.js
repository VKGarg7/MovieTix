import stripe from 'stripe';
import SubProfile from '../models/SubProfile.js';
import Booking from '../models/Booking.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { recordAudit } from '../utils/auditLog.js';
import { parsePagination, buildPageMeta } from '../utils/pagination.js';
import { getCurrentSpendPeriod } from '../utils/walletPricing.js';

const MIN_TOPUP_AMOUNT = 5;
const MAX_TOPUP_AMOUNT = 1000;
const MAX_MONTHLY_SPEND_LIMIT = 10000;

const loadOwnedSubProfile = async (userId, subProfileId) => {
    const subProfile = await SubProfile.findOne({ _id: subProfileId, parentUserId: userId });
    if (!subProfile) {
        throw new AppError('Sub-profile not found', 404, 'SUBPROFILE_NOT_FOUND');
    }
    return subProfile;
};

export const createSubProfile = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { name, contentFilter } = req.body;

    if (!name || typeof name !== 'string' || !name.trim()) {
        throw new AppError('name is required', 400, 'INVALID_INPUT');
    }
    if (contentFilter !== undefined) {
        if (typeof contentFilter !== 'object' || contentFilter === null) {
            throw new AppError('contentFilter must be an object', 400, 'INVALID_INPUT');
        }
        if (contentFilter.mode && !['allow', 'block'].includes(contentFilter.mode)) {
            throw new AppError('contentFilter.mode must be "allow" or "block"', 400, 'INVALID_INPUT');
        }
        if (contentFilter.genres !== undefined && !Array.isArray(contentFilter.genres)) {
            throw new AppError('contentFilter.genres must be an array', 400, 'INVALID_INPUT');
        }
    }

    const subProfile = await SubProfile.create({
        parentUserId: userId,
        name: name.trim(),
        contentFilter,
    });

    await recordAudit({
        req, action: 'create', entityType: 'SubProfile', entityId: subProfile._id,
        diff: { after: { name: subProfile.name, contentFilter: subProfile.contentFilter } },
        actorRole: 'parent',
    });

    req.log.info({ subProfileId: subProfile._id.toString(), userId }, 'Sub-profile created');
    res.json({ success: true, subProfile });
});

export const listSubProfiles = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const subProfiles = await SubProfile.find({ parentUserId: userId }).sort({ createdAt: 1 });
    const period = getCurrentSpendPeriod();
    res.json({
        success: true,
        subProfiles: subProfiles.map(profile => {
            const result = profile.toObject();
            result.currentMonthSpend = result.monthlySpendPeriod === period ? result.monthlySpendAmount : 0;
            return result;
        }),
    });
});

export const updateContentFilter = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { id } = req.params;
    const { contentFilter } = req.body;

    if (!contentFilter || typeof contentFilter !== 'object') {
        throw new AppError('contentFilter is required', 400, 'INVALID_INPUT');
    }
    if (contentFilter.mode && !['allow', 'block'].includes(contentFilter.mode)) {
        throw new AppError('contentFilter.mode must be "allow" or "block"', 400, 'INVALID_INPUT');
    }
    if (contentFilter.genres !== undefined && !Array.isArray(contentFilter.genres)) {
        throw new AppError('contentFilter.genres must be an array', 400, 'INVALID_INPUT');
    }

    const subProfile = await loadOwnedSubProfile(userId, id);
    const before = subProfile.toObject().contentFilter;
    subProfile.contentFilter = { ...before, ...contentFilter };
    await subProfile.save();

    await recordAudit({
        req, action: 'update', entityType: 'SubProfile', entityId: subProfile._id,
        diff: { before, after: subProfile.contentFilter },
        actorRole: 'parent',
    });

    req.log.info({ subProfileId: id, userId }, 'Sub-profile content filter updated');
    res.json({ success: true, subProfile });
});

export const topUpWallet = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { id } = req.params;
    const { amount } = req.body;
    const { origin } = req.headers;

    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < MIN_TOPUP_AMOUNT || amount > MAX_TOPUP_AMOUNT) {
        throw new AppError(`amount must be between ${MIN_TOPUP_AMOUNT} and ${MAX_TOPUP_AMOUNT}`, 400, 'INVALID_INPUT');
    }

    const subProfile = await loadOwnedSubProfile(userId, id);

    const stripeInstance = new stripe(process.env.STRIPE_SECRET_KEY);
    const session = await stripeInstance.checkout.sessions.create({
        success_url: `${origin}/account?tab=subprofiles`,
        cancel_url: `${origin}/account?tab=subprofiles`,
        line_items: [{
            price_data: {
                currency: 'usd',
                product_data: { name: `Wallet top-up for ${subProfile.name}` },
                unit_amount: Math.round(amount * 100),
            },
            quantity: 1,
        }],
        mode: 'payment',
        metadata: { mode: 'wallet_topup', subProfileId: subProfile._id.toString(), amount: amount.toString(), parentUserId: userId },
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });

    req.log.info({ subProfileId: id, userId, amount }, 'Wallet top-up checkout started');
    res.json({ success: true, url: session.url });
});

export const setFrozen = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { id } = req.params;
    const { isFrozen } = req.body;

    if (typeof isFrozen !== 'boolean') {
        throw new AppError('isFrozen must be a boolean', 400, 'INVALID_INPUT');
    }

    await loadOwnedSubProfile(userId, id);
    const subProfile = await SubProfile.findOneAndUpdate(
        { _id: id, parentUserId: userId },
        { $set: { isFrozen } },
        { new: true }
    );

    await recordAudit({
        req, action: 'update', entityType: 'Wallet', entityId: subProfile._id,
        diff: { isFrozen },
        actorRole: 'parent',
    });

    req.log.info({ subProfileId: id, userId, isFrozen }, 'Sub-profile wallet freeze state updated');
    res.json({ success: true, subProfile });
});

export const setMonthlySpendLimit = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { id } = req.params;
    const { monthlySpendLimit } = req.body;

    if (monthlySpendLimit !== null
        && (typeof monthlySpendLimit !== 'number' || !Number.isFinite(monthlySpendLimit)
            || monthlySpendLimit < 0 || monthlySpendLimit > MAX_MONTHLY_SPEND_LIMIT)) {
        throw new AppError(`monthlySpendLimit must be null or between 0 and ${MAX_MONTHLY_SPEND_LIMIT}`, 400, 'INVALID_INPUT');
    }

    await loadOwnedSubProfile(userId, id);
    const roundedLimit = monthlySpendLimit === null
        ? null
        : Math.round((monthlySpendLimit + Number.EPSILON) * 100) / 100;
    const subProfile = await SubProfile.findOneAndUpdate(
        { _id: id, parentUserId: userId },
        { $set: { monthlySpendLimit: roundedLimit } },
        { new: true }
    );

    await recordAudit({
        req, action: 'update', entityType: 'Wallet', entityId: subProfile._id,
        diff: { monthlySpendLimit: roundedLimit },
        actorRole: 'parent',
    });

    req.log.info({ subProfileId: id, userId, monthlySpendLimit: roundedLimit }, 'Sub-profile monthly wallet limit updated');
    res.json({ success: true, subProfile });
});

export const getSubProfileBookingHistory = asyncHandler(async (req, res) => {
    const { userId } = req.auth();
    const { id } = req.params;
    const { page, limit, skip } = parsePagination(req.query);

    await loadOwnedSubProfile(userId, id);

    const [bookings, total] = await Promise.all([
        Booking.find({ bookedAsSubProfile: id })
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate({ path: 'show', populate: { path: 'movie' } }),
        Booking.countDocuments({ bookedAsSubProfile: id }),
    ]);

    res.json({ success: true, bookings, pageInfo: buildPageMeta(page, limit, total) });
});
