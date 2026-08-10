import express from 'express';
import { submitCaption, voteCaption, listCaptionsForMovie } from '../controllers/captionController.js';
import { protectUser } from '../middleware/auth.js';
import { publicApiLimiter } from '../middleware/rateLimit.js';

const captionRouter = express.Router();

/**
 * @openapi
 * /captions:
 *   post:
 *     summary: Submit a community caption file for a movie in a given language
 *     tags: [Caption]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user. Only succeeds if the caller has a paid booking for a past
 *       show of this movie. fileUrl must be an externally-hosted link — this endpoint
 *       never fetches or validates the file's contents, only that the URL is well-formed.
 *       One submission per user per movie+language.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [movieId, language, fileUrl]
 *             properties:
 *               movieId: { type: string, example: "1234" }
 *               language: { type: string, example: "Spanish" }
 *               fileUrl: { type: string, example: "https://example.com/captions.srt" }
 *     responses:
 *       200:
 *         description: Submission created
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
captionRouter.post('/', protectUser, submitCaption);

/**
 * @openapi
 * /captions/{submissionId}/vote:
 *   post:
 *     summary: Upvote or downvote a community caption submission
 *     tags: [Caption]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user with a paid booking for the movie this submission belongs to.
 *       Cannot vote on your own submission. Re-voting changes your existing vote rather
 *       than adding a second one.
 *     parameters:
 *       - in: path
 *         name: submissionId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [choice]
 *             properties:
 *               choice: { type: string, enum: [up, down] }
 *     responses:
 *       200:
 *         description: Vote recorded
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
captionRouter.post('/:submissionId/vote', protectUser, voteCaption);

/**
 * @openapi
 * /captions/{movieId}:
 *   get:
 *     summary: List community caption submissions for a movie, grouped by language
 *     tags: [Caption]
 *     description: >
 *       Auth: none (public). Each language's highest-voted submission (ties broken by
 *       earliest submission) is marked isCommunityDefault — these are unofficial,
 *       community-contributed captions, not an official subtitle track.
 *     parameters:
 *       - in: path
 *         name: movieId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Captions grouped by language (empty array if none)
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
captionRouter.get('/:movieId', publicApiLimiter, listCaptionsForMovie);

export default captionRouter;
