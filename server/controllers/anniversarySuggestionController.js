import AnniversarySuggestion from '../models/AnniversarySuggestion.js';
import asyncHandler from '../utils/asyncHandler.js';
import AppError from '../utils/AppError.js';
import { resolveAnalyticsTheaterId } from './adminController.js';

export const listAnniversarySuggestions = asyncHandler(async (req, res) => {
    const scopedTheaterId = resolveAnalyticsTheaterId(req.adminContext, req.query);
    const status = req.query.status || 'pending';

    const filter = { status };
    if (scopedTheaterId) filter.theaterId = scopedTheaterId;

    const suggestions = await AnniversarySuggestion.find(filter)
        .populate('movieId')
        .sort({ anniversaryDate: 1 });

    res.json({ success: true, suggestions });
});

export const updateAnniversarySuggestionStatus = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;

    if (status !== 'dismissed' && status !== 'converted') {
        throw new AppError('status must be "dismissed" or "converted"', 400, 'INVALID_INPUT');
    }

    const scopedTheaterId = resolveAnalyticsTheaterId(req.adminContext, req.query);
    const filter = { _id: id };
    if (scopedTheaterId) filter.theaterId = scopedTheaterId;

    const suggestion = await AnniversarySuggestion.findOneAndUpdate(
        filter,
        { status },
        { new: true }
    );
    if (!suggestion) {
        throw new AppError('Suggestion not found', 404, 'SUGGESTION_NOT_FOUND');
    }

    req.log.info({ suggestionId: id, status }, 'Anniversary suggestion status updated');
    res.json({ success: true, suggestion });
});
