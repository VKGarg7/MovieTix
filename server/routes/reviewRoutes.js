import express from 'express';
import {
    getMovieReviews,
    getMyReviewForMovie,
    getMovieWatchedStatus,
    getPendingReviewModeration,
    resolveReviewModeration,
    submitVoiceReview,
    upsertReview,
} from '../controllers/reviewController.js';
import { protectAdmin, protectUser, requireSuperAdmin } from '../middleware/auth.js';
import { publicApiLimiter } from '../middleware/rateLimit.js';

const reviewRouter = express.Router();
const MAX_VOICE_NOTE_BYTES = 8 * 1024 * 1024;

/**
 * @openapi
 * /review:
 *   post:
 *     summary: Submit or edit a review for a movie
 *     tags: [Review]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user. Only succeeds if the caller has a paid booking for a show
 *       of this movie whose showDateTime is in the past. One review per user per movie
 *       — submitting again edits the existing review instead of creating a duplicate.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [movieId, rating]
 *             properties:
 *               movieId: { type: string, example: "1234" }
 *               rating: { type: integer, minimum: 1, maximum: 5, example: 4 }
 *               text: { type: string, example: "Great watch, would recommend." }
 *               spoiler: { type: boolean, default: false, description: "Self-tag this review as containing spoilers — collapsed by default for users with spoiler-safe mode on who haven't watched the movie." }
 *     responses:
 *       200:
 *         description: Review created/updated
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               review: { _id: "abc123", rating: 4, text: "Great watch, would recommend." }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         description: Caller has no completed paid booking for this movie
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
reviewRouter.post('/', protectUser, upsertReview);

/**
 * @openapi
 * /review/voice:
 *   post:
 *     summary: Submit a short voice review for a movie
 *     tags: [Review]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user with a completed, paid booking for the movie. Send an
 *       audio/webm, audio/mp4, audio/mpeg, or audio/wav body. Clips are limited to
 *       15 seconds by the client and 8 MB by the server. Clips without a usable
 *       transcript remain private until a super-admin reviews them.
 *     parameters:
 *       - in: header
 *         name: X-Movie-Id
 *         required: true
 *         schema: { type: string }
 *       - in: header
 *         name: X-Rating
 *         required: true
 *         schema: { type: integer, minimum: 1, maximum: 5 }
 *       - in: header
 *         name: X-Spoiler
 *         schema: { type: boolean, default: false }
 *     requestBody:
 *       required: true
 *       content:
 *         audio/webm:
 *           schema: { type: string, format: binary }
 *         audio/mp4:
 *           schema: { type: string, format: binary }
 *     responses:
 *       200:
 *         description: Voice review submitted, possibly pending moderation
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         description: Caller has no completed paid booking for this movie
 *       413:
 *         description: Audio exceeds 8 MB
 */
reviewRouter.post(
    '/voice',
    protectUser,
    publicApiLimiter,
    express.raw({ type: 'audio/*', limit: `${MAX_VOICE_NOTE_BYTES}b` }),
    submitVoiceReview
);

/**
 * @openapi
 * /review/admin/pending:
 *   get:
 *     summary: List reviews awaiting moderation
 *     tags: [Review]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: super-admin only. Includes private audio URLs for moderation."
 *     responses:
 *       200:
 *         description: Pending text and voice reviews
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 */
reviewRouter.get('/admin/pending', protectAdmin, requireSuperAdmin, getPendingReviewModeration);

/**
 * @openapi
 * /review/admin/{reviewId}/moderation:
 *   patch:
 *     summary: Approve or reject a pending review
 *     tags: [Review]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: reviewId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action: { type: string, enum: [approve, reject] }
 *     responses:
 *       200:
 *         description: Moderation decision saved
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
reviewRouter.patch('/admin/:reviewId/moderation', protectAdmin, requireSuperAdmin, resolveReviewModeration);

/**
 * @openapi
 * /review/me/{movieId}:
 *   get:
 *     summary: Get the authenticated user's own review for a movie, if any
 *     tags: [Review]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user. Used to pre-fill the review form for editing."
 *     parameters:
 *       - in: path
 *         name: movieId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: The caller's review, or null if none exists
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               review: null
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
reviewRouter.get('/me/:movieId', protectUser, getMyReviewForMovie);

/**
 * @openapi
 * /review/watched/{movieId}:
 *   get:
 *     summary: Check whether the authenticated user has a completed, paid booking for a movie
 *     tags: [Review]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user. Same eligibility rule as review submission — used
 *       client-side to decide whether spoiler-flagged reviews should auto-reveal.
 *     parameters:
 *       - in: path
 *         name: movieId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Watched status
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               watched: true
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
reviewRouter.get('/watched/:movieId', protectUser, getMovieWatchedStatus);

/**
 * @openapi
 * /review/{movieId}:
 *   get:
 *     summary: Get all reviews and the average rating for a movie
 *     tags: [Review]
 *     description: "Auth: none (public). Rate limited per IP."
 *     parameters:
 *       - in: path
 *         name: movieId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Reviews and aggregate rating
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               reviews: [{ _id: "abc123", rating: 4, text: "Great watch." }]
 *               averageRating: 4.2
 *               reviewCount: 15
 *       429:
 *         $ref: '#/components/responses/TooManyRequests'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
reviewRouter.get('/:movieId', publicApiLimiter, getMovieReviews);

export default reviewRouter;
