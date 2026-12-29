import express from 'express';
import { submitVenueRating } from '../controllers/venueRatingController.js';
import { protectUser } from '../middleware/auth.js';

const venueRatingRouter = express.Router();

/**
 * @openapi
 * /venue-rating:
 *   post:
 *     summary: Submit or update venue feedback for a completed booking
 *     tags: [Venue Rating]
 *     security:
 *       - bearerAuth: []
 *     description: Authenticated users may rate each of their own completed, paid bookings once and edit that rating later.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [bookingId, dimensions]
 *             properties:
 *               bookingId: { type: string }
 *               dimensions:
 *                 type: object
 *                 required: [sound, seatComfort, cleanliness, temperature]
 *                 properties:
 *                   sound: { type: integer, minimum: 1, maximum: 5 }
 *                   seatComfort: { type: integer, minimum: 1, maximum: 5 }
 *                   cleanliness: { type: integer, minimum: 1, maximum: 5 }
 *                   temperature: { type: integer, minimum: 1, maximum: 5 }
 *     responses:
 *       200:
 *         description: Venue rating saved
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthenticated'
 *       403:
 *         description: Booking is not eligible for venue feedback
 */
venueRatingRouter.post('/', protectUser, submitVenueRating);

export default venueRatingRouter;
