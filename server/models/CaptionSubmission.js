import mongoose from 'mongoose';

const voteSchema = new mongoose.Schema({
    userId: { type: String, required: true, ref: 'User' },
    choice: { type: String, required: true, enum: ['up', 'down'] },
}, { _id: false });

const captionSubmissionSchema = new mongoose.Schema({
    movieId: { type: String, required: true, ref: 'Movie' },
    language: { type: String, required: true, trim: true },
    contributorId: { type: String, required: true, ref: 'User' },
    fileUrl: { type: String, default: null },
    captionContent: { type: String, default: null, select: false },
    captionFormat: { type: String, enum: ['srt', 'vtt'], default: null },
    votes: { type: [voteSchema], default: [] },
}, { timestamps: true });

captionSubmissionSchema.index({ movieId: 1, language: 1 });
captionSubmissionSchema.index({ movieId: 1, language: 1, contributorId: 1 }, { unique: true });

const CaptionSubmission = mongoose.model('CaptionSubmission', captionSubmissionSchema);

export default CaptionSubmission;
