import Booking from '../models/Booking.js';
import GroupBooking from '../models/GroupBooking.js';
import StandingCrewExclusion from '../models/StandingCrewExclusion.js';
import User from '../models/User.js';
import AppError from './AppError.js';

export const STANDING_CREW_MIN_SHARED_BOOKINGS = 3;
export const STANDING_CREW_WINDOW_DAYS = 180;
export const MAX_STANDING_CREW_INVITES = 30;

export const getRecognizedCrew = async (userId, now = new Date()) => {
    const windowStart = new Date(now.getTime() - STANDING_CREW_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const groups = await GroupBooking.find({
        'claims.userId': userId,
        status: { $ne: 'cancelled' },
    })
        .select('claims show status')
        .populate({ path: 'show', select: 'showDateTime' });

    const completedGroups = groups.filter(group =>
        group.show?.showDateTime >= windowStart
        && group.show.showDateTime < now
    );
    if (completedGroups.length === 0) return [];

    const bookings = await Booking.find({
        groupBookingId: { $in: completedGroups.map(group => group._id) },
        isPaid: true,
        status: 'confirmed',
    }).select('groupBookingId user');
    const participantsByGroup = new Map();
    for (const booking of bookings) {
        const groupId = booking.groupBookingId.toString();
        const participants = participantsByGroup.get(groupId) || new Set();
        participants.add(booking.user);
        participantsByGroup.set(groupId, participants);
    }

    const cooccurrences = new Map();
    for (const group of completedGroups) {
        const participants = participantsByGroup.get(group._id.toString());
        if (!participants || participants.size < 2 || !participants.has(userId)) continue;
        for (const participantId of participants) {
            if (participantId === userId) continue;
            cooccurrences.set(participantId, (cooccurrences.get(participantId) || 0) + 1);
        }
    }

    const qualifyingIds = [...cooccurrences.entries()]
        .filter(([, count]) => count >= STANDING_CREW_MIN_SHARED_BOOKINGS)
        .map(([participantId]) => participantId);
    if (qualifyingIds.length === 0) return [];

    const users = await User.find({ _id: { $in: qualifyingIds } }).select('name image');
    const userById = new Map(users.map(user => [user._id, user]));
    return qualifyingIds
        .map(userId => ({
            userId,
            name: userById.get(userId)?.name || 'Moviegoer',
            image: userById.get(userId)?.image || null,
            sharedBookingCount: cooccurrences.get(userId),
        }))
        .filter(companion => userById.has(companion.userId))
        .sort((left, right) =>
            right.sharedBookingCount - left.sharedBookingCount
            || left.name.localeCompare(right.name)
        );
};

export const getAvailableStandingCrew = async (userId, now = new Date()) => {
    const [crew, exclusions] = await Promise.all([
        getRecognizedCrew(userId, now),
        StandingCrewExclusion.find({ userId }).select('excludedUserId'),
    ]);
    const excludedIds = new Set(exclusions.map(exclusion => exclusion.excludedUserId));
    return crew.filter(companion => !excludedIds.has(companion.userId));
};

export const validateStandingCrewInvitees = async (userId, inviteeUserIds) => {
    if (inviteeUserIds === undefined) return [];
    if (!Array.isArray(inviteeUserIds) || inviteeUserIds.length > MAX_STANDING_CREW_INVITES) {
        throw new AppError(`inviteeUserIds must be an array of up to ${MAX_STANDING_CREW_INVITES} users`, 400, 'INVALID_INVITEES');
    }
    if (new Set(inviteeUserIds).size !== inviteeUserIds.length
        || inviteeUserIds.some(id => typeof id !== 'string' || !id.trim() || id === userId)) {
        throw new AppError('inviteeUserIds must contain unique, valid user IDs', 400, 'INVALID_INVITEES');
    }
    if (inviteeUserIds.length === 0) return [];

    const availableIds = new Set((await getAvailableStandingCrew(userId)).map(companion => companion.userId));
    if (inviteeUserIds.some(id => !availableIds.has(id))) {
        throw new AppError('Only recognized, non-excluded crew members can be invited this way', 403, 'INVALID_CREW_INVITEE');
    }
    return inviteeUserIds;
};
