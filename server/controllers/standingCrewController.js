import StandingCrewExclusion from '../models/StandingCrewExclusion.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { getAvailableStandingCrew, getRecognizedCrew } from '../utils/standingCrew.js';

export const getUsualCrew = asyncHandler(async (req, res) => {
    const crew = await getAvailableStandingCrew(req.auth().userId);
    res.json({ success: true, crew });
});

export const excludeUsualCrewMember = asyncHandler(async (req, res) => {
    const userId = req.auth().userId;
    const { companionUserId } = req.body;
    if (typeof companionUserId !== 'string' || !companionUserId.trim() || companionUserId === userId) {
        throw new AppError('A valid companionUserId is required', 400, 'INVALID_INPUT');
    }

    const recognizedCrew = await getRecognizedCrew(userId);
    if (!recognizedCrew.some(companion => companion.userId === companionUserId)) {
        throw new AppError('This user is not currently recognized as part of your usual crew', 404, 'CREW_MEMBER_NOT_FOUND');
    }

    await StandingCrewExclusion.updateOne(
        { userId, excludedUserId: companionUserId },
        { $setOnInsert: { userId, excludedUserId: companionUserId } },
        { upsert: true }
    );

    req.log.info({ userId, companionUserId }, 'Usual-crew member excluded from future suggestions');
    res.json({ success: true, excludedUserId: companionUserId });
});
