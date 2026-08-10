import mongoose from 'mongoose';

const clubSchema = new mongoose.Schema(
    {
        theaterId: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Theater' },
        name: { type: String, required: true, trim: true },
        genreOrTag: { type: String, required: true, trim: true },
        createdBy: { type: String, required: true, ref: 'User' },
    },
    { timestamps: true }
);

clubSchema.index({ theaterId: 1 });

const Club = mongoose.model('Club', clubSchema);

export default Club;
