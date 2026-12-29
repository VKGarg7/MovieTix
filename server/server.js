import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import swaggerUi from 'swagger-ui-express';
import connectDB from './configs/db.js';
import { clerkMiddleware } from '@clerk/express'
import { serve } from "inngest/express";
import { inngest, functions } from "./inngest/index.js"
import showRouter from './routes/showRoutes.js';
import bookingRouter from './routes/bookingRoutes.js';
import groupBookingRouter from './routes/groupBookingRoutes.js';
import showtimePollRouter from './routes/showtimePollRoutes.js';
import matchSessionRouter from './routes/matchSessionRoutes.js';
import priceWatchRouter from './routes/priceWatchRoutes.js';
import waitlistRouter from './routes/waitlistRoutes.js';
import adminRouter from './routes/adminRoutes.js';
import userRouter from './routes/userRoutes.js';
import theaterRouter from './routes/theaterRoutes.js';
import screenRouter from './routes/screenRoutes.js';
import reviewRouter from './routes/reviewRoutes.js';
import venueRatingRouter from './routes/venueRatingRoutes.js';
import recommendationRouter from './routes/recommendationRoutes.js';
import couponRouter from './routes/couponRoutes.js';
import pricingRuleRouter from './routes/pricingRuleRoutes.js';
import menuRouter from './routes/menuRoutes.js';
import subscriptionRouter from './routes/subscriptionRoutes.js';
import giftCardRouter from './routes/giftCardRoutes.js';
import ticketTransferRouter from './routes/ticketTransferRoutes.js';
import communityHostRouter from './routes/communityHostRoutes.js';
import communityScreeningRouter from './routes/communityScreeningRoutes.js';
import emotionalPulseRouter from './routes/emotionalPulseRoutes.js';
import leaveNowReminderRouter from './routes/leaveNowReminderRoutes.js';
import trailerVoteRouter from './routes/trailerVoteRoutes.js';
import singAlongVoteRouter from './routes/singAlongVoteRoutes.js';
import debateRoomRouter from './routes/debateRoomRoutes.js';
import auctionRouter from './routes/auctionRoutes.js';
import subProfileRouter from './routes/subProfileRoutes.js';
import clubRouter from './routes/clubRoutes.js';
import captionRouter from './routes/captionRoutes.js';
import anniversarySuggestionRouter from './routes/anniversarySuggestionRoutes.js';
import predictionRouter from './routes/predictionRoutes.js';
import { stripeWebhooks } from './controllers/stripeWebhooks.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { logger, httpLogger } from './configs/logger.js';
import { swaggerSpec } from './configs/swagger.js';

const app = express();
const port = process.env.PORT || 3000;

await connectDB();

app.use(httpLogger);

app.use('/api/stripe' , express.raw({ type: 'application/json' }) , stripeWebhooks);

const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map(origin => origin.trim())
    : ['http://localhost:5173', 'https://movietix-rho.vercel.app'];

app.use(express.json());
app.use(cors({ origin: allowedOrigins }));
app.use(clerkMiddleware())

app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});

app.get('/', (req, res) => res.send('Server is Live!'))
app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec))
app.use('/api/inngest', serve({ client: inngest, functions }))
app.use('/api/show', showRouter)
app.use('/api/booking', bookingRouter);
app.use('/api/group-booking', groupBookingRouter);
app.use('/api/showtime-poll', showtimePollRouter);
app.use('/api/match-session', matchSessionRouter);
app.use('/api/price-watch', priceWatchRouter);
app.use('/api/waitlist', waitlistRouter);
app.use('/api/admin', adminRouter);
app.use('/api/user', userRouter);
app.use('/api/theater', theaterRouter);
app.use('/api/screen', screenRouter);
app.use('/api/review', reviewRouter);
app.use('/api/venue-rating', venueRatingRouter);
app.use('/api/recommendations', recommendationRouter);
app.use('/api/coupon', couponRouter);
app.use('/api/pricing-rule', pricingRuleRouter);
app.use('/api/menu', menuRouter);
app.use('/api/subscription', subscriptionRouter);
app.use('/api/gift-card', giftCardRouter);
app.use('/api/ticket-transfer', ticketTransferRouter);
app.use('/api/community-host', communityHostRouter);
app.use('/api/community-screening', communityScreeningRouter);
app.use('/api/emotional-pulse', emotionalPulseRouter);
app.use('/api/leave-now-reminder', leaveNowReminderRouter);
app.use('/api/trailer-vote', trailerVoteRouter);
app.use('/api/sing-along-vote', singAlongVoteRouter);
app.use('/api/debate-room', debateRoomRouter);
app.use('/api/clubs', clubRouter);
app.use('/api/captions', captionRouter);
app.use('/api/admin/anniversary-suggestions', anniversarySuggestionRouter);
app.use('/api/auction', auctionRouter);
app.use('/api/sub-profile', subProfileRouter);
app.use('/api/predictions', predictionRouter);

app.use(notFoundHandler);
app.use(errorHandler);

app.listen(port, () => logger.info(`Server listening at http://localhost:${port}`));
