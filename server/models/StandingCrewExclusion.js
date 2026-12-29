import mongoose from 'mongoose';

const standingCrewExclusionSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, ref: 'User' },
        excludedUserId: { type: String, required: true, ref: 'User' },
    },
    { timestamps: true }
);

standingCrewExclusionSchema.index({ userId: 1, excludedUserId: 1 }, { unique: true });

const StandingCrewExclusion = mongoose.model('StandingCrewExclusion', standingCrewExclusionSchema);

export default StandingCrewExclusion;
