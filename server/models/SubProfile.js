import mongoose from "mongoose";

const subProfileSchema = new mongoose.Schema({
    parentUserId: {type: String, required: true, ref: 'User', index: true},
    name: {type: String, required: true},
    contentFilter: {
        mode: {type: String, enum: ['allow', 'block'], default: 'block'},
        genres: {type: [String], default: []},
    },
    walletBalance: {type: Number, default: 0, min: 0},
    isFrozen: {type: Boolean, default: false},
}, {timestamps: true});

const SubProfile = mongoose.model('SubProfile', subProfileSchema);

export default SubProfile;
