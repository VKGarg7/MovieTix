import express from 'express';
import {
    createSubProfile, listSubProfiles, updateContentFilter, topUpWallet, setFrozen, setMonthlySpendLimit, getSubProfileBookingHistory,
} from '../controllers/subProfileController.js';
import { protectUser } from '../middleware/auth.js';

const subProfileRouter = express.Router();

/**
 * @openapi
 * /sub-profile:
 *   post:
 *     summary: Create a sub-profile (kid) linked to the signed-in parent account
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user. No separate Clerk identity is created; the sub-profile is scoped under the caller's own account."
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name]
 *             properties:
 *               name: { type: string, example: "Kid A" }
 *               contentFilter:
 *                 type: object
 *                 properties:
 *                   mode: { type: string, enum: [allow, block] }
 *                   genres: { type: array, items: { type: string } }
 *     responses:
 *       200:
 *         description: Sub-profile created
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
subProfileRouter.post('/', protectUser, createSubProfile);

/**
 * @openapi
 * /sub-profile:
 *   get:
 *     summary: List sub-profiles belonging to the signed-in parent account
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user."
 *     responses:
 *       200:
 *         description: List of sub-profiles
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
subProfileRouter.get('/', protectUser, listSubProfiles);

/**
 * @openapi
 * /sub-profile/{id}/filter:
 *   patch:
 *     summary: Update a sub-profile's content filter
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user, must own the sub-profile. Does not retroactively affect
 *       bookings already made under the previous filter.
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
 *             required: [contentFilter]
 *             properties:
 *               contentFilter:
 *                 type: object
 *                 properties:
 *                   mode: { type: string, enum: [allow, block] }
 *                   genres: { type: array, items: { type: string } }
 *     responses:
 *       200:
 *         description: Content filter updated
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
subProfileRouter.patch('/:id/filter', protectUser, updateContentFilter);

/**
 * @openapi
 * /sub-profile/{id}/topup:
 *   post:
 *     summary: Start a Stripe checkout session to top up a sub-profile's wallet balance
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: >
 *       Auth: signed-in user, must own the sub-profile. This is a real payment — the wallet
 *       balance is only credited once Stripe confirms payment via the checkout.session.completed
 *       webhook, not when this endpoint is called.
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
 *             required: [amount]
 *             properties:
 *               amount: { type: number, example: 20 }
 *     responses:
 *       200:
 *         description: Stripe checkout session created
 *         content:
 *           application/json:
 *             example:
 *               success: true
 *               url: "https://checkout.stripe.com/c/pay/cs_test_..."
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
subProfileRouter.post('/:id/topup', protectUser, topUpWallet);

/**
 * @openapi
 * /sub-profile/{id}/freeze:
 *   patch:
 *     summary: Freeze or unfreeze a sub-profile's wallet
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user, must own the sub-profile. A frozen wallet blocks all bookings regardless of balance."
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
 *             required: [isFrozen]
 *             properties:
 *               isFrozen: { type: boolean }
 *     responses:
 *       200:
 *         description: Freeze state updated
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
subProfileRouter.patch('/:id/freeze', protectUser, setFrozen);

/**
 * @openapi
 * /sub-profile/{id}/allowance:
 *   patch:
 *     summary: Set or clear a sub-profile's monthly wallet spending limit
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user, must own the sub-profile. Pass null to remove the limit; the limit resets at the start of each UTC month."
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
 *             required: [monthlySpendLimit]
 *             properties:
 *               monthlySpendLimit: { type: number, nullable: true, minimum: 0, maximum: 10000, example: 50 }
 *     responses:
 *       200:
 *         description: Monthly limit updated
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
subProfileRouter.patch('/:id/allowance', protectUser, setMonthlySpendLimit);

/**
 * @openapi
 * /sub-profile/{id}/bookings:
 *   get:
 *     summary: Get a sub-profile's booking history
 *     tags: [SubProfile]
 *     security:
 *       - bearerAuth: []
 *     description: "Auth: signed-in user, must own the sub-profile."
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Booking history
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         $ref: '#/components/responses/ServerError'
 */
subProfileRouter.get('/:id/bookings', protectUser, getSubProfileBookingHistory);

export default subProfileRouter;
