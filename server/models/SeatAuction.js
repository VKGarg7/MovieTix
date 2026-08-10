import mongoose from "mongoose";

const bidSchema = new mongoose.Schema({
    userId: { type: String, required: true, ref: 'User' },
    amount: { type: Number, required: true },
    at: { type: Date, default: Date.now },
}, { _id: false });

const seatAuctionSchema = new mongoose.Schema({
    show: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Show' },
    seatId: { type: String, required: true },
    bids: { type: [bidSchema], default: [] },
    closesAt: { type: Date, required: true },
    charityId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommunityHost', default: null },
    charitySplitPercent: { type: Number, min: 0, max: 100, default: null },
    status: { type: String, enum: ['active', 'closed', 'cancelled'], default: 'active' },
    winningBid: {
        userId: { type: String, default: null },
        amount: { type: Number, default: null },
    },
    winningBookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', default: null },
}, { timestamps: true });

seatAuctionSchema.index({ show: 1, seatId: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });

const SeatAuction = mongoose.model('SeatAuction', seatAuctionSchema);

export default SeatAuction;
