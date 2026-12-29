import Booking from '../models/Booking.js';
import PointsTransaction from '../models/PointsTransaction.js';
import User from '../models/User.js';

export const FIRST_TIMER_BONUS_POINTS = 100;

export const getFirstTimerBonusAtClaim = async (claimantUserId, organizerUserId) => {
    if (claimantUserId === organizerUserId) return null;

    const [priorBooking, claimant] = await Promise.all([
        Booking.exists({ user: claimantUserId }),
        User.findById(claimantUserId).select('name'),
    ]);
    if (priorBooking) return null;

    return {
        eligibleAtClaim: true,
        organizerUserId,
        claimantName: claimant?.name?.trim() || 'Guest',
    };
};

export const awardFirstTimerBonusForPaidBooking = async (booking) => {
    const bonus = booking?.firstTimerBonus;
    if (!booking?.isPaid || booking.status !== 'confirmed' || !bonus?.eligibleAtClaim) return false;

    const description = `First-timer bonus · ${bonus.claimantName}'s first booking`;
    try {
        await PointsTransaction.create({
            user: bonus.organizerUserId,
            delta: FIRST_TIMER_BONUS_POINTS,
            reason: 'first_timer_bonus',
            booking: booking._id.toString(),
            description,
            firstTimerClaimant: booking.user,
        });
        return true;
    } catch (error) {
        if (error.code === 11000 && error.keyPattern?.firstTimerClaimant) return false;
        throw error;
    }
};

export const reverseFirstTimerBonusForBooking = async (bookingId) => {
    const bonus = await PointsTransaction.findOne({ booking: bookingId, reason: 'first_timer_bonus' });
    if (!bonus) return false;

    try {
        await PointsTransaction.create({
            user: bonus.user,
            delta: -bonus.delta,
            reason: 'reversed_first_timer_bonus',
            booking: bookingId,
            description: `First-timer bonus reversed · ${bonus.description.replace(/^First-timer bonus · /, '')}`,
        });
        return true;
    } catch (error) {
        if (error.code === 11000 && error.keyPattern?.booking) return false;
        throw error;
    }
};
