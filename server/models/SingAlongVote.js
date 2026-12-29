import mongoose from 'mongoose';

const ballotSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, ref: 'User' },
        movieId: { type: String, required: true, ref: 'Movie' },
    },
    { _id: false }
);

const singAlongVoteSchema = new mongoose.Schema(
    {
        theaterId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Theater' },
        candidateMovieIds: {
            type: [String],
            required: true,
            validate: {
                validator: ids => ids.length >= 2 && ids.length <= 8 && new Set(ids).size === ids.length,
                message: 'candidateMovieIds must contain 2-8 unique movies',
            },
        },
        votes: { type: [ballotSchema], default: [] },
        status: { type: String, enum: ['open', 'approved', 'scheduled', 'rejected'], default: 'open' },
        winningMovieId: { type: String, default: null, ref: 'Movie' },
        selectedMovieId: { type: String, default: null, ref: 'Movie' },
        resolutionNote: { type: String, default: '' },
        resolvedBy: { type: String, default: null, ref: 'User' },
        resolvedAt: { type: Date, default: null },
    },
    { timestamps: true }
);

singAlongVoteSchema.index(
    { theaterId: 1, status: 1 },
    { unique: true, partialFilterExpression: { status: 'open' } }
);
singAlongVoteSchema.index({ theaterId: 1, createdAt: -1 });

const SingAlongVote = mongoose.model('SingAlongVote', singAlongVoteSchema);

export default SingAlongVote;
