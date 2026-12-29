import mongoose from 'mongoose';

const predictionEntrySchema = new mongoose.Schema({
    prediction: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Prediction' },
    userId: { type: String, required: true, ref: 'User' },
    answer: { type: String, required: true },
    pointsAwarded: { type: Number, default: 0 },
}, { timestamps: true });

predictionEntrySchema.index({ prediction: 1, userId: 1 }, { unique: true });

const PredictionEntry = mongoose.model('PredictionEntry', predictionEntrySchema);
export default PredictionEntry;
