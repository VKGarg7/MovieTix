import mongoose from 'mongoose';

const clubMemberSchema = new mongoose.Schema(
    {
        club: { type: mongoose.Schema.Types.ObjectId, required: true, ref: 'Club' },
        user: { type: String, required: true, ref: 'User' },
        visibleToClub: { type: Boolean, default: false },
    },
    { timestamps: true }
);

clubMemberSchema.index({ club: 1, user: 1 }, { unique: true });

const ClubMember = mongoose.model('ClubMember', clubMemberSchema);

export default ClubMember;
