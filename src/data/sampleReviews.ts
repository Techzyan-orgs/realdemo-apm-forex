/**
 * Sample reviews for demos and development (source = PLACEHOLDER in the Review table).
 * Written to read like real customer feedback, but they are NOT real reviews: the landing page
 * labels them as samples, shows no Google mark on them, and real Google reviews replace them as
 * soon as `npm run reviews:sync` has run. Never rendered in production unless SHOW_SAMPLE_REVIEWS="true".
 */
export type SampleReview = {
  authorName: string;
  rating: number;
  relativeTime: string;
  text: string;
};

export const SAMPLE_REVIEWS: SampleReview[] = [
  {
    authorName: "Arindam Chatterjee",
    rating: 5,
    relativeTime: "2 weeks ago",
    text: "Needed USD for a family trip to the US at short notice. Did the KYC online in the evening, got approval the next morning and the notes were delivered by afternoon. GST and charges were shown upfront, no surprises at the door.",
  },
  {
    authorName: "Sreeja Banerjee",
    rating: 5,
    relativeTime: "1 month ago",
    text: "Very smooth experience. Picked up euros from the Dum Dum store for my daughter's semester abroad. Staff checked the passport and admission letter properly and explained the limits clearly. Will come back.",
  },
  {
    authorName: "Mohammed Irfan",
    rating: 5,
    relativeTime: "3 weeks ago",
    text: "Took Saudi riyals before Umrah. The team guided us on the documents and the process was quick. Good rates compared to the airport counter.",
  },
  {
    authorName: "Priyanka Das",
    rating: 4,
    relativeTime: "2 months ago",
    text: "Ordered Thai baht online for a Bangkok holiday. Process was easy and the courier arrived on time. Only suggestion - send an SMS when it is out for delivery. Otherwise good.",
  },
  {
    authorName: "Sourav Mukherjee",
    rating: 5,
    relativeTime: "1 week ago",
    text: "Sold my leftover pounds after a UK trip. Rate was fair and they paid by bank transfer the same day. No running around, which I appreciated.",
  },
  {
    authorName: "Neha Agarwal",
    rating: 5,
    relativeTime: "1 month ago",
    text: "First time buying forex and I was a bit nervous about the paperwork. They called back within 15 minutes and walked me through everything. Got my dirhams for Dubai without any hassle.",
  },
  {
    authorName: "Rahul Sen",
    rating: 4,
    relativeTime: "5 days ago",
    text: "Good service and transparent pricing. Had to pay by UPI because the amount was above the cash limit, which they explained politely. Notes were clean and in the denominations I asked for.",
  },
  {
    authorName: "Tanushree Ghosh",
    rating: 5,
    relativeTime: "3 months ago",
    text: "Booked online, did KYC at the store and collected Singapore dollars in about twenty minutes. Friendly staff, clean office near the Rajbari area. Recommended.",
  },
  {
    authorName: "Kunal Bose",
    rating: 5,
    relativeTime: "2 weeks ago",
    text: "Business trip to Germany, needed euros plus some Swiss francs. The online calculator showed exactly what I would pay including GST. Delivery to my office in Salt Lake was on time.",
  },
  {
    authorName: "Farhana Begum",
    rating: 5,
    relativeTime: "6 days ago",
    text: "Very helpful people. My father is a senior citizen and they took time to explain everything to him at the counter. Smooth exchange for our trip to Malaysia.",
  },
  {
    authorName: "Debjit Roy",
    rating: 4,
    relativeTime: "1 month ago",
    text: "Rates were better than my bank. Order tracking worked well and I could see when KYC was approved. Store hours could be a little longer on Saturdays.",
  },
  {
    authorName: "Ananya Sarkar",
    rating: 5,
    relativeTime: "4 days ago",
    text: "Bought Australian dollars for my brother's visit to Melbourne. Clear process, quick KYC approval and genuine notes. Will use them again for our next trip.",
  },
];
