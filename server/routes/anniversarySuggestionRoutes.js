import express from 'express';
import { listAnniversarySuggestions, updateAnniversarySuggestionStatus } from '../controllers/anniversarySuggestionController.js';
import { protectAdmin } from '../middleware/auth.js';

const anniversarySuggestionRouter = express.Router();

/**
 * @openapi
 * /admin/anniversary-suggestions:
 *   get:
 *     summary: List anniversary rewatch suggestions
 *     tags: [AnniversarySuggestion]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: admin only. theaterAdmin is scoped to their own theater; superAdmin sees all
 *       theaters unless a theaterId query param is provided. Defaults to status=pending.
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [pending, dismissed, converted], default: pending }
 *       - in: query
 *         name: theaterId
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: List of suggestions
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         $ref: '#/components/responses/Forbidden'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
anniversarySuggestionRouter.get('/', protectAdmin, listAnniversarySuggestions);

/**
 * @openapi
 * /admin/anniversary-suggestions/{id}:
 *   patch:
 *     summary: Dismiss an anniversary suggestion or mark it converted into a show
 *     tags: [AnniversarySuggestion]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: admin only, scoped to the owning theater for theaterAdmin."
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status: { type: string, enum: [dismissed, converted] }
 *     responses:
 *       200:
 *         description: Suggestion updated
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
anniversarySuggestionRouter.patch('/:id', protectAdmin, updateAnniversarySuggestionStatus);

export default anniversarySuggestionRouter;
