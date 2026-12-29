import mongoose from 'mongoose';

const dimensionSchema = new mongoose.Schema(
    {
        sound: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
        seatComfort: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
        cleanliness: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
        temperature: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
    },
    { _id: false }
);

const venueRatingSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, ref: 'User' },
        theaterId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Theater' },
        screenId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Screen' },
        bookingId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Booking', unique: true },
        dimensions: { type: dimensionSchema, required: true },
    },
    { timestamps: true }
);

venueRatingSchema.index({ screenId:  1, createdAt: -1 });
venueRatingSchema.index({ theaterId: 1, createdAt: -1 });

const VenueRating = mongoose.model('VenueRating', venueRatingSchema);

export default VenueRating;
