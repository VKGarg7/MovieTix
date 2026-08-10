import SubProfile from '../models/SubProfile.js';
import AppError from '../utils/AppError.js';

export const loadVerifiedSubProfile = async (userId, subProfileId) => {
    const subProfile = await SubProfile.findOne({ _id: subProfileId, parentUserId: userId });
    return subProfile;
};

export const resolveActingProfile = async (req, res, next) => {
    try {
        const { userId } = req.auth();
        const subProfileId = req.headers['x-acting-profile'] || req.body?.subProfileId;

        if (!subProfileId) {
            req.actingProfile = { type: 'parent' };
            return next();
        }

        const subProfileDoc = await loadVerifiedSubProfile(userId, subProfileId);
        if (!subProfileDoc) {
            return next(new AppError('Sub-profile not found or not owned by you', 403, 'NOT_AUTHORIZED'));
        }

        req.actingProfile = { type: 'sub', subProfileId: subProfileDoc._id.toString(), subProfileDoc };
        next();
    } catch (error) {
        next(error);
    }
};
