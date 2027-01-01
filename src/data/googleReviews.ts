/**
 * Real reviews copied word for word from APB Forex's Google Business Profile on 2027-01-01.
 * Never edit the wording or add invented reviews. Google shows only a relative age ("3 months ago"),
 * so `postedAround` is approximate; the age on the card is worked out from it and stays current.
 */
export type GoogleReview = {
  authorName: string;
  /** profile photo in public/reviews; without one the card shows the initial */
  photo?: string;
  rating: number;
  /** YYYY-MM-DD, approximate */
  postedAround: string;
  text: string;
};

/** Newest first. */
export const GOOGLE_REVIEWS: GoogleReview[] = [
  {
    authorName: "Priya Sarkar",
    photo: "/reviews/priya-sarkar.webp",
    rating: 5,
    postedAround: "2026-12-25",
    text: "I had a very pleasant experience with them with an urgent request for foreign currency, as I've missed it in the last moment.\nThey were prompt to respond and even extended working hours to let me come and collect the currency in cash.\nThey also provided a very competent foreign exchange rate for Baht.\n10/10 would recommend.\nThank you",
  },
  {
    authorName: "tanisha saha",
    photo: "/reviews/tanisha-saha.webp",
    rating: 5,
    postedAround: "2026-12-18",
    text: "Very helpful.The rate is genuine and the service is excellent.\nPlease do visit here if you need to change your currency for smooth travelling.\nThank you!",
  },
  {
    authorName: "Omkar Singh",
    photo: "/reviews/omkar-singh.webp",
    rating: 5,
    postedAround: "2026-12-18",
    text: "It’s in good prime location we get good exchange rate 😃",
  },
  {
    authorName: "SINTIYAZ AHMED",
    photo: "/reviews/sintiyaz-ahmed.webp",
    rating: 5,
    postedAround: "2026-12-11",
    text: "People were good and friendly, helpful before my international journey",
  },
  {
    authorName: "GOLU Photographer",
    photo: "/reviews/golu-photographer.webp",
    rating: 5,
    postedAround: "2026-12-11",
    text: "I had a wonderful experience with APB Forex Pvt. Ltd. during my currency exchange. Their service was excellent, the staff was very professional, and the entire process was smooth and hassle-free. I truly appreciate their friendly and trustworthy service. I would highly recommend APB Forex Pvt. Ltd. to anyone looking for a safe, reliable, and stress-free money exchange experience. You can confidently choose them for your currency exchange needs. Keep up the great work!",
  },
  {
    authorName: "ridhwansh charan",
    photo: "/reviews/ridhwansh-charan.webp",
    rating: 5,
    postedAround: "2026-12-01",
    text: "The best currency exchange service will be get here...\nEasy to exchange all countries currency in easy way\nThank you APB FOREX",
  },
  {
    authorName: "Harsh Chutke",
    photo: "/reviews/harsh-chutke.webp",
    rating: 5,
    postedAround: "2026-12-01",
    text: "Staff is polite and they give very good exchange rates and there are no hidden charges\nHighly recommended",
  },
  {
    authorName: "Kawal Sandhu",
    photo: "/reviews/kawal-sandhu.webp",
    rating: 5,
    postedAround: "2026-12-01",
    text: 'Great experience! The exchange rates were very fair, and the entire process was quick and hassle-free. The staff was polite and professional. Highly recommended for currency exchange!"',
  },
  {
    authorName: "Mohammad WASIM",
    photo: "/reviews/mohammad-wasim.webp",
    rating: 5,
    postedAround: "2026-11-01",
    text: "Good service well behaviour good communication every staff are well educated I am very satisfied",
  },
  {
    authorName: "Rupam Saha",
    rating: 5,
    postedAround: "2026-11-01",
    text: "Very nice behaviour. Good exchange rate . Must recommend",
  },
  {
    authorName: "NAVEEN JOHN",
    photo: "/reviews/naveen-john.webp",
    rating: 5,
    postedAround: "2026-10-01",
    text: "Best currency exchange in kolkata . It’s also near the airport and the process was simple and convenient. Best in town!",
  },
  {
    authorName: "Puja Shaw",
    photo: "/reviews/puja-shaw.webp",
    rating: 5,
    postedAround: "2026-10-01",
    text: "The people here are very nice and the work is done very quickly. The customers are treated very well and it is very close to the airport.",
  },
  {
    authorName: "RAHUL PAL",
    photo: "/reviews/rahul-pal.webp",
    rating: 5,
    postedAround: "2026-10-01",
    text: "Had a great experience here. Quick service, fair exchange rate and RBI authorized. Staff is very helpful. Will definitely come again.",
  },
  {
    authorName: "Aditya Singh",
    photo: "/reviews/aditya-singh.webp",
    rating: 5,
    postedAround: "2026-10-01",
    text: "Great exchange rates and top-notch customer service! The owner was super courteous and friendly. Highly recommended. Thanks APB FOREX PRIVATE LIMITED",
  },
  {
    authorName: "Malay Roy",
    photo: "/reviews/malay-roy.webp",
    rating: 5,
    postedAround: "2026-10-01",
    text: "The experience was quite good. It was very efficient to convert inr to usd with minimal exchange rate",
  },
  {
    authorName: "Kiran Kale",
    photo: "/reviews/kiran-kale.webp",
    rating: 5,
    postedAround: "2026-08-01",
    text: "Great exchange rates and top-notch customer service! The shop owner was super courteous and friendly. Highly recommended",
  },
  {
    authorName: "Aitijhya Basu",
    photo: "/reviews/aitijhya-basu.webp",
    rating: 5,
    postedAround: "2026-08-01",
    text: "Very well behavior and very quick service. The employers are very kind. This is my 4th time I’m taking their service and I’m fully satisfied.",
  },
  {
    authorName: "Rikash Naorem",
    photo: "/reviews/rikash-naorem.webp",
    rating: 5,
    postedAround: "2026-07-01",
    text: '"I had an excellent experience with APB FOREX PVT. LTD. Their service is highly professional, transparent, and customer-friendly. The staff are knowledgeable, responsive, and always ready to assist with foreign exchange requirements. The exchange process is smooth, rates are competitive, and transactions are handled efficiently. I appreciate their commitment to customer satisfaction and timely service. I would highly recommend APB FOREX PVT. LTD. to anyone looking for reliable and trustworthy forex services."',
  },
  {
    authorName: "SheRpa",
    photo: "/reviews/sherpa.webp",
    rating: 5,
    postedAround: "2026-06-01",
    text: "Excellent service by APB Forex Private Limited. The staff was very polite, professional, and helpful throughout the currency exchange process. Rates were competitive and the transaction was smooth and fast. They explained everything clearly and provided proper documentation. Highly recommended for anyone looking for reliable forex services near the airport.",
  },
  {
    authorName: "Ashish kumar Roy",
    photo: "/reviews/ashish-kumar-roy.webp",
    rating: 5,
    postedAround: "2026-04-01",
    text: "Extremely satisfied with the service.\nI needed foreign currency on short notice, and APB made the process incredibly smooth. The staff was professional and helpful, and the delivery was prompt. Highly recommend them for hassle-free currency exchange.\nThanks to the Owner and All Members.",
  },
];
