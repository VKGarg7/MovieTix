import mongoose from 'mongoose';

const anniversarySuggestionSchema = new mongoose.Schema({
    movieId: { type: String, required: true, ref: 'Movie' },
    theaterId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Theater' },
    anniversaryYear: { type: Number, required: true },
    anniversaryDate: { type: Date, required: true },
    confidence: { type: String, enum: ['high', 'medium', 'low'], required: true },
    rationale: { type: String, required: true },
    marketingCopy: { type: String, required: true },
    occupancySampleSize: { type: Number, default: 0 },
    status: { type: String, enum: ['pending', 'dismissed', 'converted'], default: 'pending' },
}, { timestamps: true });

anniversarySuggestionSchema.index({ movieId: 1, theaterId: 1, anniversaryYear: 1 }, { unique: true });
anniversarySuggestionSchema.index({ theaterId: 1, status: 1 });

const AnniversarySuggestion = mongoose.model('AnniversarySuggestion', anniversarySuggestionSchema);

export default AnniversarySuggestion;
