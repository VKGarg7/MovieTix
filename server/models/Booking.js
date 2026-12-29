import mongoose from "mongoose";
import crypto from "crypto";

const bookingSchema = new mongoose.Schema({
    user: {type: String, required: true, ref: 'User'},
    show: {type: String, required: true, ref: 'Show'},
    amount: {type: Number, required: true},
    originalAmount: {type: Number},
    couponCode: {type: String, default: null},
    discountAmount: {type: Number, default: 0},
    pointsRedeemed: {type: Number, default: 0},
    pointsDiscountAmount: {type: Number, default: 0},
    bookedSeats: {type: Array, required: true},
    snacks: {type: [{
        menuItem: {type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', required: true},
        name: {type: String, required: true},
        price: {type: Number, required: true},
        quantity: {type: Number, required: true, min: 1},
    }], default: []},
    snacksAmount: {type: Number, default: 0},
    concessionPickedUp: {type: Boolean, default: false},
    isPaid: {type: Boolean, default: false},
    paymentLink: {type: String},
    paymentIntentId: {type: String},
    status: {type: String, enum: ['pending', 'confirmed', 'cancelled', 'pending-cancellation', 'pending-reschedule'], default: 'pending'},
    groupBookingId: {type: mongoose.Schema.Types.ObjectId, ref: 'GroupBooking', default: null},
    groupBookingSeats: {type: [String], default: []},
    firstTimerBonus: {
        eligibleAtClaim: { type: Boolean, default: false },
        organizerUserId: { type: String, ref: 'User', default: null },
        claimantName: { type: String, default: null },
    },
    waitlistEntryId: {type: mongoose.Schema.Types.ObjectId, ref: 'Waitlist', default: null},
    postCreditsAlertSent: {type: Boolean, default: false},
    passportStampProcessed: {type: Boolean, default: false},
    bingePassCreditUsed: {type: Boolean, default: false},
    bingePassCreditAmount: {type: Number, default: 0},
    giftCardCode: {type: String, default: null},
    giftCardAmountUsed: {type: Number, default: 0},
    bookedAsSubProfile: {type: mongoose.Schema.Types.ObjectId, ref: 'SubProfile', default: null},
    ticketNonce: {type: String, default: () => crypto.randomBytes(9).toString('base64url')},
    leaveNowReminderOptedIn: {type: Boolean, default: false},
    leaveNowReminderScheduledAt: {type: Date, default: null},
    leaveNowReminderSent: {type: Boolean, default: false},
    weatherRescheduleEligible: {type: Boolean, default: false},
    weatherRescheduleFlaggedAt: {type: Date, default: null},
    weatherRescheduleReason: {type: String, default: null},
    weatherRescheduledFrom: {type: String, ref: 'Show', default: null},
    weatherRescheduledAt: {type: Date, default: null},
    ticketProtection: {
        purchased: { type: Boolean, default: false },
        feeAmount: { type: Number, default: 0 },
        feeCollected: { type: Boolean, default: false },
        feeRefunded: { type: Boolean, default: false },
        invokedAt: { type: Date, default: null },
        reason: { type: String, enum: ['illness', 'transit-failure', 'work-emergency', 'other', null], default: null },
        action: { type: String, enum: ['refund', 'reschedule', null], default: null },
        reviewFlag: { type: Boolean, default: false },
        reviewFlaggedAt: { type: Date, default: null },
    },
} , {timestamps: true});

bookingSchema.index({ groupBookingId: 1, isPaid: 1, status: 1 });

const Booking = mongoose.model('Booking', bookingSchema);

export default Booking;