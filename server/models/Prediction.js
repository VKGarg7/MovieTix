import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema({
    movieId: { type: String, required: true, ref: 'Movie' },
    question: { type: String, required: true, trim: true, maxlength: 300 },
    options: {
        type: [{ type: String, trim: true, maxlength: 100 }],
        required: true,
        validate: {
            validator: options => options.length >= 2 && options.length <= 8 && new Set(options.map(option => option.toLowerCase())).size === options.length,
            message: 'A prediction must have 2-8 unique options',
        },
    },
    resolvesAt: { type: Date, required: true },
    correctAnswer: { type: String, default: null },
    status: {
        type: String,
        enum: ['open', 'resolving', 'resolved', 'voiding', 'void'],
        default: 'open',
        required: true,
    },
    createdBy: { type: String, required: true, ref: 'User' },
    resolvedAt: { type: Date, default: null },
    voidReason: { type: String, default: null, maxlength: 500 },
}, { timestamps: true });

predictionSchema.index({ status: 1, resolvesAt: 1 });

const Prediction = mongoose.model('Prediction', predictionSchema);
export default Prediction;
