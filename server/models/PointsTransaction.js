import mongoose from "mongoose";

const pointsTransactionSchema = new mongoose.Schema({
    user: { type: String, required: true, ref: 'User' },
    delta: { type: Number, required: true },
    reason: {
        type: String,
        enum: ['earned', 'redeemed', 'refunded_redemption', 'reversed_earning', 'first_timer_bonus', 'reversed_first_timer_bonus', 'prediction_reward', 'reversed_prediction_reward'],
        required: true,
    },
    booking: { type: String, ref: 'Booking', default: null },
    description: { type: String, default: null },
    firstTimerClaimant: { type: String, ref: 'User', default: null },
    predictionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Prediction', default: null },
    predictionEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'PredictionEntry', default: null },
}, { timestamps: true });

pointsTransactionSchema.index({ user: 1, createdAt: -1 });
pointsTransactionSchema.index({ booking: 1, reason: 1 });
pointsTransactionSchema.index(
    { firstTimerClaimant: 1 },
    { unique: true, partialFilterExpression: { firstTimerClaimant: { $type: 'string' } } }
);
pointsTransactionSchema.index(
    { booking: 1 },
    { unique: true, partialFilterExpression: { reason: 'reversed_first_timer_bonus' } }
);
pointsTransactionSchema.index(
    { predictionEntryId: 1, reason: 1 },
    {
        unique: true,
        partialFilterExpression: {
            predictionEntryId: { $type: 'objectId' },
        },
    }
);

const PointsTransaction = mongoose.model('PointsTransaction', pointsTransactionSchema);
export default PointsTransaction;
