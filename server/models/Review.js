import mongoose from 'mongoose';

const reviewSchema = new mongoose.Schema(
    {
        user: { type: String, required: true, ref: 'User' },
        movie: { type: String, required: true, ref: 'Movie' },
        rating: { type: Number, required: true, min: 1, max: 5 },
        text: { type: String, default: '' },
        spoiler: { type: Boolean, default: false },
        audioUrl: { type: String, default: null },
        audioPublicId: { type: String, select: false },
        transcriptStatus: {
            type: String,
            enum: ['none', 'available', 'unavailable'],
            default: 'none',
        },
        moderationStatus: {
            type: String,
            enum: ['approved', 'pending', 'rejected'],
            default: 'approved',
        },
        moderationReason: {
            type: String,
            enum: ['transcription_unavailable', 'content_flagged', 'moderation_unavailable', null],
            default: null,
        },
    },
    { timestamps: true }
);

reviewSchema.index({ user: 1, movie: 1 }, { unique: true });

const Review = mongoose.model('Review', reviewSchema);

export default Review;
