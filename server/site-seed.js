/**
 * Default website content (taken from codeofx.com) and the plan set that matches its pricing section.
 * Everything here is editable afterwards in Admin → Website. Seeding only fills EMPTY tables, so edits are never overwritten.
 */
import { q, tx } from './lib/db.js';
import { now } from './lib/util.js';

const U = (v) => v; // -1 = unlimited
export const PLAN_DEFS = [
  ['Free', 'free', 'Get started with the basics', 0, 0, 0, { projects: 1, messages: -1, contacts: 10, team_members: 0, templates: -1, campaigns_month: 2, bot_replies: 10, flows: 10 }, ['AI Chat Bot', 'API and Webhook Access'], 1],
  ['Standard', 'standard', 'For small businesses', 499, 0, 3828, { projects: 1, messages: -1, contacts: 500, team_members: 3, templates: -1, campaigns_month: 20, bot_replies: 50, flows: 10 }, ['AI Chat Bot', 'API and Webhook Access'], 0],
  ['Professional', 'professional', 'For growing teams', 999, 0, 9588, { projects: 3, messages: -1, contacts: 2000, team_members: 5, templates: -1, campaigns_month: 20, bot_replies: 100, flows: 25 }, ['AI Chat Bot', 'API and Webhook Access'], 0],
  ['Enterprise', 'enterprise', 'No limits', 1499, 0, 14388, { projects: -1, messages: -1, contacts: -1, team_members: -1, templates: -1, campaigns_month: -1, bot_replies: -1, flows: -1 }, ['AI Chat Bot', 'API and Webhook Access'], 0],
];
export function insertPlans() {
  PLAN_DEFS.forEach((p, i) => q.run('INSERT INTO plans(name,slug,tagline,price_monthly,price_quarterly,price_yearly,limits,features,trial_days,visible,is_default,sort_order,created_at) VALUES(?,?,?,?,?,?,?,?,0,1,?,?,?)', p[0], p[1], p[2], p[3], p[4], p[5], JSON.stringify(p[6]), JSON.stringify(p[7]), p[8], i, now()));
}
/** Databases created by the first release used different plans. Swap them only if nobody has subscribed yet. */
export function migratePlans() {
  if (q.get(`SELECT 1 FROM plans WHERE slug='starter'`) && !q.val('SELECT COUNT(*) FROM subscriptions') && !q.val('SELECT COUNT(*) FROM payments')) tx(() => { q.run('DELETE FROM plans'); insertPlans(); });
}

const LEGAL_FOOT = (email) => `Company Name: Code of X\nWebsite: https://codeofx.com/\nMobile: +91 9507196648\nAddress: Boring Road, Patna, Bihar, India – 800001\nEmail: ${email}`;
const EMAIL = 'info@BlueSkyAge.in';

const PRIVACY = `Code of X is committed to protecting your privacy. This Privacy Policy explains how we collect, use, store, and protect your information when you use our services.

## 1. Information We Collect
We may collect the following information:
- **Personal Information:** Name, email address, and phone number.
- **Business Information:** Company name, GSTIN, and other business details.
- **Usage Data:** Information about how you use our website and services.
- **Contact Information:** Contact lists and related information required to provide WhatsApp API services.
- **Payment Information:** Transaction details processed through payment providers.

## 2. How We Use Your Information
We use your information to provide WhatsApp API services, process payments, send service updates, provide customer support, improve our platform, maintain security, and comply with applicable laws.

## 3. Data Security
We take reasonable measures to protect your information against unauthorized access, alteration, disclosure, or destruction. These measures may include SSL/TLS encryption, secure payment processing, restricted access, and periodic security reviews.

## 4. Data Sharing
Code of X does not sell personal information to third parties. We may share information with WhatsApp and Meta to provide API functionality, payment processors to process transactions, service providers to operate our services, and legal authorities when required by law.

## 5. Data Retention
We retain account information for as long as necessary to provide our services and meet legal obligations. Where applicable, we aim to delete or anonymize personal information within 90 days of an account deletion request, unless further retention is legally required.

## 6. Your Privacy Rights
Subject to applicable law, you may request access to your personal information, request corrections, request deletion, withdraw consent where applicable, opt out of promotional communications, and contact us with privacy-related questions or complaints.

## 7. Cookies
Our website may use cookies to maintain essential functionality, manage user sessions, and understand website usage. Analytics cookies will be used with consent where required by law.

## 8. Contact Information
${LEGAL_FOOT(EMAIL)}`;

const REFUND = `This Refund Policy explains the conditions under which customers may request refunds for services purchased from Code of X.

## 1. Introduction
This Refund Policy explains the conditions under which customers may request refunds for services purchased from Code of X.

## 2. Refund Eligibility
Refund requests may be considered in the following circumstances:
- **Duplicate Payment:** Verified duplicate payments may be refunded.
- **Failed Transaction:** If payment is deducted but the service is not activated, we will investigate and provide an appropriate resolution.
- **Service Not Delivered:** If a paid service is not delivered as agreed, a refund may be considered.
- **Technical Issues:** Significant unresolved technical issues may qualify for review.
- **Incorrect Charges:** Verified billing errors may be corrected or refunded.

## 3. Non-Refundable Situations
Except where required by law or agreed in writing, refunds may not be available for services fully delivered as agreed, benefits already consumed, incorrect information provided by the customer, or account restrictions resulting from violations of applicable terms or platform policies.

## 4. Free Trials and Demonstrations
Free trials and demonstrations do not automatically guarantee a refund on a later paid purchase. Any charges, subscription terms, or conversion to a paid plan will be communicated before they take effect.

## 5. How to Request a Refund
Contact our support team and provide the following details:
- Full name.
- Registered email address or mobile number.
- Transaction ID or payment reference.
- Payment date and amount.
- Reason for the refund request.
- Supporting documents, if available.

## 6. Refund Processing Time
We aim to review refund requests within 7–10 business days after receiving the required information. Approved refunds will generally be initiated through the original payment method where possible. The time taken for funds to appear depends on the payment provider or bank.

## 7. Cancellation Policy
Customers who wish to cancel a service should contact Code of X as soon as possible. Cancellation eligibility and any applicable charges depend on the purchased service and the terms communicated at the time of purchase.

## 8. Third-Party Payment Providers
Payments may be processed by third-party payment gateways or financial institutions. We will provide reasonable assistance with verifying eligible transactions and tracking approved refunds.

## 9. Changes to This Policy
We may update this Refund Policy to reflect changes in our services, payment processes, or legal requirements. Updated terms will be published on our website. Changes will not override rights customers already have under applicable law.

## 10. Contact Information
${LEGAL_FOOT(EMAIL)}`;

const USER_TERMS = `These Terms and Conditions govern your access to and use of the Code of X website, platform, and services. By using our services, you agree to these terms.

## 1. Introduction
These Terms and Conditions govern your access to and use of the Code of X website, platform, and services. By using our services, you agree to these terms.

## 2. Our Services
Code of X may provide WhatsApp API integration, business messaging solutions, communication tools, and related digital services. Service availability may depend on your selected plan and third-party providers.

## 3. Account Registration
You must provide accurate registration information, protect your account credentials, and notify us of suspected unauthorized access. You are responsible for activities carried out through your account, subject to applicable law.

## 4. Acceptable Use
You must not use our services for spam, fraud, unlawful activities, unauthorized messaging, privacy violations, malicious software, or attempts to bypass platform restrictions.

## 5. Third-Party Services
Our services may depend on WhatsApp, Meta, payment gateways, hosting providers, and other third-party platforms. Their own terms and policies may also apply.

## 6. Fees and Payments
Service fees will be communicated before purchase. Customers must pay applicable charges and taxes according to their selected plan. Additional third-party charges will be disclosed where applicable.

## 7. Refunds and Cancellations
Refund eligibility is governed by our Refund Policy and applicable law. Customers may contact our support team to request a cancellation or refund. Nothing in these terms removes mandatory consumer rights.

## 8. Free Trials and Demonstrations
Free trials and demonstrations may be offered for selected services. Duration, availability, limitations, and any charges for continued use will be communicated where applicable.

## 9. Intellectual Property
Website content, original designs, logos, graphics, and materials are owned by or licensed to Code of X unless otherwise stated. They may not be reproduced or commercially exploited without permission, except where permitted by law.

## 10. Service Availability
We aim to provide reliable services but cannot guarantee uninterrupted operation. Maintenance, technical issues, or third-party outages may affect availability.

## 11. Account Suspension
We may restrict or suspend accounts for material violations, fraud, security risks, legal requirements, or other justified reasons, subject to applicable law and contractual obligations.

## 12. Limitation of Liability
To the extent permitted by law, Code of X will not be liable for indirect or consequential losses arising from service use. Nothing in these terms excludes liability that cannot legally be excluded.

## 13. Privacy
Your use of our services is also subject to our Privacy Policy. You are responsible for ensuring that information you upload or process through our services is collected and used lawfully.

## 14. Changes to These Terms
We may update these terms to reflect changes in our services or legal requirements. Updated terms will be published on our website, with notice or consent provided where required by law.

## 15. Governing Law
These terms are governed by the applicable laws of India. Disputes will be handled by competent courts or authorities having jurisdiction under applicable law.

## 16. Contact Information
${LEGAL_FOOT(EMAIL)}`;

const VENDOR_TERMS = `These Vendor Terms and Conditions govern the relationship between Code of X and vendors, suppliers, contractors, or service providers who provide products or services to the company.

## 1. Introduction
These Vendor Terms and Conditions govern the relationship between Code of X and vendors, suppliers, contractors, or service providers who provide products or services to the company.

## 2. Vendor Registration
Vendors must provide accurate business information, contact details, tax information, payment details, and any licenses or registrations required for their services.

## 3. Scope of Services
Vendors must provide products and services according to the scope, specifications, quality standards, and delivery timelines agreed upon in writing.

## 4. Vendor Responsibilities
- Provide services professionally and within agreed timelines.
- Comply with applicable Indian laws and regulations.
- Maintain accurate invoices and business records.
- Protect confidential company and customer information.
- Obtain required licenses and permissions.
- Avoid fraudulent, misleading, or unlawful business practices.

## 5. Pricing and Payments
- Vendor fees and payment schedules must be agreed upon in writing.
- Vendors must submit accurate invoices.
- Applicable taxes, including GST, will be handled according to Indian law.
- Additional charges require prior written approval.

## 6. Delivery and Quality
Vendors must meet agreed delivery dates and quality requirements. Delays or defects must be reported promptly and resolved according to the applicable agreement.

## 7. Confidentiality
Vendors must use confidential information only for authorized business purposes and must not disclose it to unauthorized persons. These obligations continue after the business relationship ends.

## 8. Data Protection
Vendors must handle personal and business information lawfully, maintain appropriate security measures, restrict access to authorized personnel, and promptly report suspected data breaches.

## 9. Third-Party Platform Compliance
Where services involve WhatsApp, Meta, payment gateways, or other third-party platforms, vendors must follow applicable platform policies. Spam, fraudulent messaging, and unauthorized data collection are prohibited.

## 10. Intellectual Property
Each party retains ownership of intellectual property it owned before the business relationship. Ownership and licensing of newly created deliverables must be specified in the applicable written agreement.

## 11. Subcontracting
Vendors must obtain prior written approval before subcontracting obligations where required by the applicable agreement. Vendors remain responsible for their approved subcontractors.

## 12. Ethical Conduct
Vendors must conduct business honestly and professionally. Fraud, bribery, kickbacks, and other unlawful business practices are prohibited.

## 13. Liability
Vendor liability and responsibility for claims or losses will be determined by the applicable written agreement and relevant law. Nothing in these terms excludes liability that cannot legally be excluded.

## 14. Suspension and Termination
Either party may terminate the relationship according to the applicable agreement. Code of X may suspend or terminate an engagement for material breach, fraud, security risks, or legal requirements, subject to applicable law.

## 15. Force Majeure
Neither party will be responsible for delays caused by circumstances beyond its reasonable control, to the extent recognized by applicable law.

## 16. Amendments
These terms may be updated from time to time. Changes affecting existing engagements will be communicated as appropriate.

## 17. Governing Law
These terms are governed by the applicable laws of India. Disputes will be handled by competent courts or forums having jurisdiction under applicable law.

## 18. Contact Information
${LEGAL_FOOT(EMAIL)}`;

const HOME = {
  sections: [
    { type: 'hero', id: 'home', badge: 'NEW', pill: 'Official WhatsApp Business API Platform', title: 'Power Your Business with WhatsApp API',
      subtitle: 'Send broadcasts, automate replies, manage team inbox, and grow your business with our powerful WhatsApp Business API platform.',
      primary_label: 'Start Free Trial', primary_link: '/app#/register', secondary_label: 'Explore Features', secondary_link: '#features',
      chips: ['Meta Official API', 'Setup in 10 minutes', '24/7 Support'],
      demo_name: 'Code of X', demo_status: 'online',
      demo_messages: [
        { from: 'user', text: 'Hi! I want to know about your plans', time: '10:02' },
        { from: 'bot', text: '👋 Welcome! I am your AI assistant. Choose an option below:', time: '10:02', buttons: ['View Pricing', 'Book a Demo'] },
        { from: 'user', text: 'Book a Demo', time: '10:03' },
        { from: 'bot', text: '✅ Done! Your demo is booked. Our expert will call you shortly.', time: '10:03' },
      ],
      demo_badges: [{ value: '98.6%', label: 'DELIVERED' }, { value: '24/7 Active', label: 'AI REPLIES' }] },
    { type: 'stats', id: 'stats', items: [{ value: '10K+', label: 'ACTIVE USERS' }, { value: '50M+', label: 'MESSAGES SENT' }, { value: '99.9%', label: 'UPTIME' }, { value: '6+', label: 'YEARS EXPERIENCE' }] },
    { type: 'integrations', id: 'integrations', title: 'SEAMLESS INTEGRATIONS', items: ['Shopify', 'WooCommerce', 'Stripe Checkout', 'Razorpay UPI', 'Cashfree', 'Webhooks', 'Custom REST APIs'] },
    { type: 'features', id: 'features', eyebrow: 'FEATURES', title: 'Powerful Features for Modern Business', subtitle: 'Everything you need to manage WhatsApp communication at scale.',
      items: [
        { icon: 'broadcast', title: 'Bulk Broadcasting', text: 'Send personalized messages to thousands of customers at once.' },
        { icon: 'bot', title: 'AI Chatbot', text: 'Automate customer support with intelligent AI-powered chatbot.' },
        { icon: 'users', title: 'Team Inbox', text: 'Manage all conversations with team collaboration tools.' },
        { icon: 'chart', title: 'Campaign Manager', text: 'Create, schedule and track marketing campaigns.' },
        { icon: 'file', title: 'Template Manager', text: 'Create and manage WhatsApp message templates easily.' },
        { icon: 'userplus', title: 'Contact Management', text: 'Import, organize and segment your contacts.' },
        { icon: 'grid', title: 'Analytics Dashboard', text: 'Track message delivery, read rates and campaign performance.' },
        { icon: 'plug', title: 'API Integration', text: 'Connect with your existing tools via RESTful API.' },
      ] },
    { type: 'steps', id: 'how-it-works', eyebrow: 'HOW IT WORKS', title: 'Go live in 3 simple steps',
      items: [
        { title: 'Create your account', text: 'Sign up in under 2 minutes and choose a plan that fits your business.' },
        { title: 'Connect WhatsApp', text: 'Link your official WhatsApp Business number through Meta embedded signup.' },
        { title: 'Launch and grow', text: 'Send campaigns, automate replies and watch your sales grow on autopilot.' },
      ] },
    { type: 'showcase', id: 'enterprise', eyebrow: 'ENTERPRISE GRADE', title: 'Business Automation, Perfected.',
      text: 'Our platform enables secure, reliable, and policy-compliant customer communication for businesses of all sizes using advanced automation solutions.',
      bullets: ['Secure Infrastructure', 'Rules-based Workflows', 'Global Reach', 'Lightning Fast Delivery'],
      panel_title: 'API CONNECTED', panel_note: 'Sample dashboard preview',
      metrics: [{ label: 'CAMPAIGNS SENT', value: '24,892', delta: '+12%' }, { label: 'READ RATE', value: '87.4%', delta: '+6.1%' }, { label: 'BOT RESOLVED', value: '78.4%', delta: '+4.2%' }, { label: 'NEW LEADS', value: '3,128', delta: '+18%' }] },
    { type: 'pricing', id: 'pricing', eyebrow: 'PRICING', title: 'Simple, Transparent Pricing', subtitle: 'Choose the plan that fits your business needs.', note: '+ WhatsApp Cloud Messaging Charges' },
    { type: 'testimonials', id: 'testimonials', eyebrow: 'CUSTOMER SUCCESS', title: 'What Our Clients Say', subtitle: 'Read reviews from business owners who scaled their operations using our tools.',
      items: [
        { quote: 'Code of X completely transformed how we connect with customers. The WhatsApp API lets us reach 10,000+ customers with a single click. Contact management has never been this easy.', name: 'Rajesh Sharma', role: 'Founder, ShopEasy India' },
        { quote: 'The automation and bot reply features are outstanding. Our response time dropped from 5 minutes to just 30 seconds, and customer satisfaction increased by 40%.', name: 'Priya Mehta', role: 'Head of Customer Success, UrbanClap Services' },
        { quote: 'The dashboard is incredibly intuitive. WhatsApp Business setup took just 10 minutes. We now run 50+ campaigns daily and our sales have grown 3x.', name: 'Amit Patel', role: 'Digital Marketing Manager, FreshBasket' },
      ] },
    { type: 'about', id: 'about-us', eyebrow: 'OUR COMPANY', title: 'About Code of X', text: 'Code of X is a leading technology company specializing in WhatsApp Business API solutions.',
      mission_title: 'Our Mission', mission: 'To empower businesses with cutting-edge WhatsApp communication tools.', vision_title: 'Our Vision', vision: "To be India's #1 WhatsApp Business API platform.",
      stats: [{ value: '10K+', label: 'ACTIVE USERS' }, { value: '50M+', label: 'MESSAGES SENT' }, { value: '99.9%', label: 'UPTIME' }, { value: '6+', label: 'YEARS EXPERIENCE' }] },
    { type: 'faq', id: 'faq', eyebrow: 'SUPPORT CENTER', title: 'Frequently Asked Questions',
      items: [
        { q: 'How do I sign up for Code of X?', a: "Signing up is quick and easy. Click the Register button, fill in your details, and you'll be ready to go in under 2 minutes." },
        { q: 'Can I import my existing customer contacts?', a: 'Code of X supports importing contacts through XLSX and CSV files. You can easily upload your existing customer database and start sending messages right away.' },
        { q: 'What kind of support does Code of X offer?', a: 'Code of X offers customer support through live chat, email, and phone. Our dedicated team is here to help you with any issues or questions you might have.' },
      ] },
    { type: 'cta', id: 'get-started', title: 'Ready to grow with WhatsApp?', text: 'Join businesses that automate sales and support with Code of X.', primary_label: 'Start Free Trial', primary_link: '/app#/register', secondary_label: 'Chat with us', secondary_link: '@whatsapp' },
  ],
};

const POSTS = [
  ['whatsapp-business-api-complete-guide-2026', 'WhatsApp Business API: The Complete Guide for Indian Businesses in 2026', 'GUIDE', '2026-05-05',
`India has over 500 million WhatsApp users, making it the largest WhatsApp market in the world. For businesses, this presents an incredible opportunity to connect with customers on the platform they already use every day.

In this comprehensive guide, we will walk you through everything you need to know about WhatsApp Business API and how your business can leverage it for growth.

## What is WhatsApp Business API?
WhatsApp Business API is the enterprise-grade solution from Meta that allows medium and large businesses to communicate with customers at scale. Unlike the regular WhatsApp Business app, the API lets you:
- Send messages to thousands of customers simultaneously
- Automate responses with AI-powered chatbots
- Integrate WhatsApp with your existing CRM and tools
- Manage multiple agents on a single WhatsApp number
- Send template messages for notifications, reminders, and marketing

## Why Indian Businesses Need WhatsApp API
Here are some eye-opening statistics:
- 98% message open rate (compared to 20% for emails)
- Over 500 million WhatsApp users in India
- 175 million people message a business on WhatsApp daily
- 40% higher response rate compared to traditional channels

## Key Features of WhatsApp Business API
### 1. Bulk Messaging & Campaigns
Send promotional messages, offers, and updates to thousands of customers at once with template messages approved by Meta.

### 2. AI-Powered Chatbots
Automate customer support with intelligent chatbots that can handle FAQs, order tracking, appointment booking, and more — 24/7.

### 3. Multi-Agent Support
Allow multiple team members to handle conversations from a single WhatsApp number. Perfect for customer support teams.

### 4. Rich Media Messages
Send images, videos, documents, location pins, and interactive buttons to create engaging customer experiences.

### 5. Template Messages
Pre-approved message templates for order confirmations, shipping updates, payment reminders, and promotional campaigns.

### 6. Analytics & Reporting
Track message delivery, read rates, response times, and campaign performance with detailed analytics.

## How to Get Started with Code of X
1. Register on our platform at codeofx.com
2. Complete Facebook Business verification
3. Connect your WhatsApp Business number
4. Create message templates and get them approved
5. Start sending campaigns and automating replies

The entire setup takes less than 10 minutes with our guided onboarding process.

## Pricing
Code of X offers flexible plans starting from FREE:
- **Free Plan:** perfect for testing and small businesses
- **Standard Plan (₹499/month):** for growing businesses
- **Professional Plan (₹999/month):** advanced campaigns and automation
- **Enterprise Plan (₹1,499/month):** unlimited contacts, campaigns, bot replies and team members

## Conclusion
WhatsApp Business API is no longer optional for Indian businesses — it is essential. With Code of X, you can get started in minutes and transform how you communicate with your customers.`],

  ['setup-whatsapp-business-api-10-minutes', 'How to Set Up WhatsApp Business API in 10 Minutes', 'SETUP', '2026-05-12',
`Setting up WhatsApp Business API used to take weeks of technical work. With Code of X, you can be up and running in just 10 minutes. Here is your step-by-step guide.

## Prerequisites
Before you begin, make sure you have:
- A Facebook Business account
- A phone number not already registered on WhatsApp
- Basic business details (name, address, website)

## Step 1: Create Your Account (2 minutes)
Visit codeofx.com and click Get Started. Fill in your business details, email, and create a password.

## Step 2: Facebook Business Verification (3 minutes)
Open WhatsApp Configuration in your dashboard. This will guide you through connecting your Facebook Business account and verifying your business. If you already have a verified Facebook Business account, this step takes just 30 seconds.

## Step 3: Connect Your WhatsApp Number (2 minutes)
Enter the phone number you want to use for WhatsApp Business API. You will receive a verification code via SMS. Enter the code and your number is connected.

## Step 4: Create Your First Template (2 minutes)
Go to Templates in your dashboard. Create a message template for your first campaign. We provide ready-made example templates you can customize. Submit for Meta approval (usually approved within minutes to a couple of days).

## Step 5: Send Your First Message (1 minute)
Once your template is approved, go to Campaigns. Select your contacts, choose your template, and hit Send. Congratulations — you have just sent your first WhatsApp Business API message!

## Troubleshooting Common Setup Issues
- **Facebook verification pending:** Make sure your business details match exactly with your Facebook Business page.
- **OTP not received:** Try using a different phone number or check if the number is already registered on WhatsApp.
- **Template rejected:** Review Meta's template guidelines and ensure your message is not promotional without proper opt-in.

## What Next?
After setup, explore these features:
- Set up automated bot replies for common questions
- Import your contact list for bulk messaging
- Configure team members for multi-agent support
- Integrate with your CRM via API

## Need Help?
Our support team is available via WhatsApp at +91 9507196648 or email at info@BlueSkyAge.in. We are happy to help you get started!`],

  ['whatsapp-marketing-strategies-10x-roi', 'WhatsApp Marketing Strategies That Generate 10X ROI', 'MARKETING', '2026-05-19',
`WhatsApp marketing is one of the most powerful channels available to Indian businesses today. With a 98% open rate and 45% click-through rate, WhatsApp outperforms email, SMS, and social media marketing combined.

Here are proven strategies that our clients use to generate 10X return on their marketing investment.

## Strategy 1: Segmented Campaigns
Do not send the same message to everyone. Segment your audience based on:
- Purchase history
- Location
- Interest categories
- Engagement level

Segmented campaigns see 3x higher conversion rates compared to broadcast messages.

## Strategy 2: Interactive Messages
Use WhatsApp's interactive message features:
- Quick Reply buttons for easy responses
- List messages for product catalogs
- CTA buttons linking to your website
- Carousel messages for multiple products

Interactive messages increase engagement by 40% compared to plain text.

## Strategy 3: Automated Follow-ups
Set up automated follow-up sequences:
- Day 1: Welcome message with offer
- Day 3: Product recommendations
- Day 7: Reminder with urgency
- Day 14: Feedback request

Automated sequences recover 25% of abandoned conversations.

## Strategy 4: Festive and Event Campaigns
India loves festivals! Plan campaigns around:
- Diwali special offers
- Holi greetings with discount codes
- Independence Day sales
- New Year promotions
- Local festivals and events

Festive campaigns generate 5x more engagement than regular promotions.

## Strategy 5: Customer Loyalty Programs
Use WhatsApp to run loyalty programs:
- Points tracking via automated messages
- Exclusive offers for repeat customers
- Birthday and anniversary greetings
- VIP early access to new products

Loyalty programs increase customer lifetime value by 30%.

## Strategy 6: Rich Media Content
Go beyond text:
- Product demo videos
- Customer testimonial clips
- Infographic price lists
- Before-after comparison images

Rich media messages have 60% higher engagement.

## Measuring Your ROI
Track these key metrics in your Code of X dashboard:
- Message delivery rate
- Open rate
- Click-through rate
- Conversion rate
- Revenue per campaign

## Conclusion
WhatsApp marketing is not just about sending messages — it is about building relationships. With the right strategy and a powerful platform, you can achieve 10X ROI on your marketing spend.`],

  ['whatsapp-chatbot-vs-human-support', 'WhatsApp Chatbot vs Human Support: Why You Need Both', 'AI & AUTOMATION', '2026-05-26',
`The debate between AI chatbots and human support is not about choosing one over the other. The most successful businesses use both strategically. Here is how to build the perfect hybrid support system.

## The Case for Chatbots
AI chatbots excel at:
- **24/7 availability:** never miss a customer query
- **Instant responses:** no waiting time
- **Handling repetitive questions:** FAQs, order status, business hours
- **Scalability:** handle 1000+ conversations simultaneously
- **Cost efficiency:** reduce support costs by up to 60%

## The Case for Human Agents
Human agents are essential for:
- Complex problem solving
- Emotional intelligence and empathy
- High-value sales conversations
- Escalation handling
- Building personal relationships

## The Hybrid Approach
Here is how to combine both effectively:

### Level 1: Chatbot (Handles 70% of queries)
- Greeting and welcome messages
- FAQ responses
- Order status and tracking
- Business hours and location
- Product information
- Appointment booking

### Level 2: Smart Routing (Identifies complex queries)
- Keyword detection for escalation triggers
- Time-based rules for office hours routing
- A hand-off word that pauses the bot for that customer

### Level 3: Human Agent (Handles 30% of queries)
- Sales inquiries
- Complaints and refunds
- Technical support
- VIP customer handling

## Setting Up with Code of X
Code of X makes it easy to set up this hybrid system:
1. Configure your AI chatbot with your own instructions
2. Set up the flow builder for conversation paths
3. Define a hand-off word so customers can reach a human
4. Add team members as agents
5. Set business hours and an away message for when your team is offline

## Best Practices
- Always give customers the option to talk to a human
- Train your chatbot with real conversation data
- Monitor bot performance and improve regularly
- Set clear handoff protocols between bot and human
- Use chatbot analytics to identify common pain points

## Results You Can Expect
- 60% reduction in response time
- 40% decrease in support costs
- 25% increase in customer satisfaction
- 70% of queries resolved without human intervention

## Conclusion
The future of customer support is hybrid — AI chatbots for speed and efficiency, human agents for empathy and complex problem-solving. With Code of X, you can set up this system in minutes.`],

  ['common-whatsapp-api-mistakes-india', '5 Common WhatsApp API Mistakes Indian Businesses Make', 'TIPS', '2026-06-02',
`WhatsApp Business API is powerful, but misusing it can lead to account restrictions, blocks, or poor results. Here are the 5 most common mistakes Indian businesses make — and how to avoid them.

## Mistake 1: Sending Messages Without Opt-in
**The Problem:** Many businesses import contact lists and start sending promotional messages without getting proper consent.

**The Consequence:** WhatsApp can flag your number for spam, reduce your messaging quality rating, and eventually block your account.

**The Solution:**
- Always get explicit opt-in before messaging
- Use sign-up forms, website widgets, or QR codes for opt-in
- Keep records of when and how customers opted in
- Provide easy opt-out options in every message

## Mistake 2: Ignoring Template Guidelines
**The Problem:** Submitting message templates that violate Meta's policies — too promotional, misleading, or containing prohibited content.

**The Consequence:** Templates get rejected, campaigns get delayed, and repeated violations can affect your account standing.

**The Solution:**
- Read Meta's template guidelines carefully
- Start from our ready-made example templates
- Keep promotional content balanced with value
- Avoid ALL CAPS, excessive emojis, or misleading claims

## Mistake 3: Not Setting Up Automated Responses
**The Problem:** Leaving customers waiting for hours or days for a reply.

**The Consequence:** Poor customer experience, lost sales, and negative brand perception.

**The Solution:**
- Set up instant auto-replies for common queries
- Configure business hours with away messages
- Use chatbots for 24/7 basic support
- Ensure human agents respond within 15 minutes during business hours

## Mistake 4: Sending Too Many Messages
**The Problem:** Bombarding customers with daily promotional messages.

**The Consequence:** High unsubscribe rates, spam reports, and reduced messaging quality score.

**The Solution:**
- Limit promotional messages to 2-4 per month
- Focus on value — tips, updates, exclusive offers
- Segment your audience for relevant messaging
- Track engagement and adjust frequency accordingly

## Mistake 5: Not Tracking Performance
**The Problem:** Sending campaigns without analyzing results.

**The Consequence:** Wasted budget, missed optimization opportunities, and declining ROI.

**The Solution:**
- Use the analytics dashboard and message logs
- Track delivery, read and failure rates
- A/B test different message formats
- Optimize send times based on engagement data
- Monitor your quality rating regularly

## Bonus Tip: Stay Updated with Policy Changes
Meta regularly updates WhatsApp Business policies. Stay informed through:
- Our blog
- Meta Business Help Center
- WhatsApp Business API documentation

## Conclusion
Avoiding these 5 mistakes will help you maintain a healthy WhatsApp Business account and maximize your marketing ROI.`],

  ['whatsapp-business-api-pricing-india-2026', 'WhatsApp Business API Pricing in India: Complete 2026 Guide', 'PRICING', '2026-06-09',
`Understanding WhatsApp Business API pricing can be confusing. This guide breaks down every cost component so you can plan your budget effectively.

## How WhatsApp API Pricing Works
WhatsApp charges per conversation, not per message. A conversation is a 24-hour window that starts when a message is delivered.

There are two types of conversations:

### 1. Business-Initiated Conversations
When your business sends the first message (using a template). These cost more because they are marketing or utility messages.

### 2. User-Initiated Conversations
When the customer messages you first. These are cheaper and include the first 1,000 free conversations per month.

## WhatsApp Conversation Rates for India (2026)
- Marketing conversations: Rs 0.70 per conversation
- Utility conversations: Rs 0.30 per conversation
- Authentication conversations: Rs 0.25 per conversation
- Service conversations: Free (first 1,000 per month)

Note: Prices are approximate and may vary. Check Meta's official pricing for current rates.

## Code of X Platform Pricing
In addition to WhatsApp's conversation charges, Code of X charges a platform fee:

### Free Plan: Rs 0/month
- 10 contacts and 2 campaigns per month
- 10 bot replies and 10 bot flows
- AI chatbot and API access

### Standard Plan: Rs 499/month
- 500 contacts and 20 campaigns per month
- 50 bot replies and 10 bot flows
- 3 team members

### Professional Plan: Rs 999/month
- 2,000 contacts and 20 campaigns per month
- 100 bot replies and 25 bot flows
- 5 team members

### Enterprise Plan: Rs 1,499/month
- Unlimited contacts, campaigns, bot replies and bot flows
- Unlimited team members

## Cost Comparison: WhatsApp vs Other Channels
- WhatsApp API: Rs 0.30-0.70 per conversation, 98% open rate
- SMS Marketing: Rs 0.15-0.25 per message, 20% open rate
- Email Marketing: Rs 0.02-0.05 per email, 15-20% open rate
- Facebook Ads: Rs 5-50 per click, variable conversion

While WhatsApp costs more per message, the ROI is significantly higher due to exceptional engagement rates.

## How to Minimize Costs
1. Use free service conversations for customer support
2. Segment your audience to avoid wasteful broadcasts
3. Optimize template messages for higher engagement
4. Use chatbots to handle common queries automatically
5. Monitor your messaging quality score to avoid penalties

## ROI Calculator
If you send 1,000 marketing messages at Rs 0.70 each:
- Total cost: Rs 700
- With 98% open rate: 980 people see your message
- With 10% conversion rate: 98 conversions
- If average order value is Rs 500: Rs 49,000 revenue
- ROI: 70X return on messaging cost

## Conclusion
WhatsApp Business API pricing in India is very affordable, especially considering the exceptional engagement rates. With Code of X's platform starting at FREE, there is no reason not to get started.`],
];

const excerptOf = (text) => text.split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('-')).trim().slice(0, 160);

/** Fills the website tables when they are empty. Safe to call on every start. */
export function seedSite() {
  tx(() => {
    if (!q.val('SELECT COUNT(*) FROM site_pages')) {
      const add = (slug, title, kind, path, o) => q.run('INSERT INTO site_pages(slug,title,kind,path,nav_label,in_nav,nav_order,footer_group,footer_order,published,system,meta_title,meta_description,content,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?,?,?)',
        slug, title, kind, path, o.nav || null, o.in_nav ? 1 : 0, o.nav_order || 0, o.footer || '', o.footer_order || 0, o.system ? 1 : 0, o.meta_title || null, o.meta_description || null, JSON.stringify(o.content), now());
      add('home', 'Home', 'home', '/', { nav: 'Home', in_nav: 1, nav_order: 1, footer: 'quick', footer_order: 1, system: 1, content: HOME });
      add('features', 'Features', 'text', '/features', { nav: 'Features', in_nav: 1, nav_order: 2, footer: 'quick', footer_order: 2, content: { redirect: '/#features' } });
      add('pricing', 'Pricing', 'text', '/pricing', { nav: 'Pricing', in_nav: 1, nav_order: 3, footer: 'quick', footer_order: 3, content: { redirect: '/#pricing' } });
      add('about', 'About Us', 'text', '/about', { nav: 'About Us', in_nav: 1, nav_order: 4, footer: 'quick', footer_order: 4, content: { redirect: '/#about-us' } });
      add('contact', 'Contact Us', 'contact', '/contact', { nav: 'Contact Us', in_nav: 1, nav_order: 5, footer: 'resources', footer_order: 1, system: 1, content: { eyebrow: 'GET IN TOUCH', heading: 'How Can We Help?', intro: 'Have questions about WhatsApp Business API, integrations, or pricing? Contact our customer support team or visit our offices.', email_note: 'Our support team responds to most inquiries within 24 hours.', phone_note: 'Connect directly with an agent via phone or WhatsApp chat.', visit_note: 'Come by our corporate headquarters for coffee and a consultation.', form_title: 'Send Us a Message' } });
      add('blog', 'Blog', 'blog', '/blog', { nav: 'Blog', in_nav: 1, nav_order: 6, footer: 'resources', footer_order: 2, system: 1, content: { eyebrow: 'UPDATES & GUIDES', heading: 'Our Blog', intro: 'Insights, setup tutorials, and marketing strategies for WhatsApp Business API.', cta_label: 'Get Started Free', cta_link: '/app#/register' } });
      add('privacy-policy', 'Privacy Policy', 'text', '/privacy-policy', { footer: 'legal', footer_order: 1, content: { eyebrow: 'LEGAL POLICY', subtitle: 'Code of X · WhatsApp Business API Platform', updated: 'Last Updated: October 2026', text: PRIVACY } });
      add('refund-policy', 'Refund & Cancellation Policy', 'text', '/refund-policy', { nav: 'Refund Policy', footer: 'legal', footer_order: 2, content: { eyebrow: 'REFUND POLICY', subtitle: 'Code of X · WhatsApp Business API Platform', updated: 'Last Updated: October 2026', text: REFUND } });
      add('user-terms', 'User Terms', 'text', '/terms-and-policies/user_terms', { footer: 'legal', footer_order: 3, content: { eyebrow: 'LEGAL AGREEMENT', subtitle: 'Code of X · WhatsApp Business API Platform', updated: '', text: USER_TERMS } });
      add('vendor-terms', 'Vendor Terms', 'text', '/terms-and-policies/vendor_terms', { footer: 'legal', footer_order: 4, content: { eyebrow: 'LEGAL AGREEMENT', subtitle: 'Code of X · WhatsApp Business API Platform', updated: '', text: VENDOR_TERMS } });
    }
    if (!q.val('SELECT COUNT(*) FROM blog_posts')) {
      for (const [slug, title, category, date, content] of POSTS) {
        q.run('INSERT INTO blog_posts(slug,title,category,excerpt,content,author,published,published_at,created_at) VALUES(?,?,?,?,?,?,1,?,?)', slug, title, category, excerptOf(content), content, 'Code of X Team', new Date(date + 'T09:00:00Z').toISOString(), now());
      }
    }
  });
}

// One-time rebrand of databases created before the rename (BlueSky Agency -> Code of X). Idempotent.
function fixLogoPaths() {
  { const r = q.get("SELECT value FROM settings WHERE key='favicon_url'"); if (r && /favicon(-v2)?\.png/.test(r.value)) q.run("UPDATE settings SET value=? WHERE key='favicon_url'", JSON.stringify('/brand/favicon-v3.png')); }
  q.run("UPDATE tutorials SET description=replace(description, ' (Placeholder video: replace it in Admin → Tutorial Videos.)', '') WHERE description LIKE '%Placeholder video%'");
  // v3: stored logo paths from earlier releases point at cached files; move them to the -v2 versions
  for (const k of ['logo', 'mark', 'favicon']) { const r = q.get('SELECT value FROM settings WHERE key=?', k + '_url'); if (r && JSON.parse(r.value || '""') === `/brand/${k}.png`) q.run('UPDATE settings SET value=? WHERE key=?', JSON.stringify(`/brand/${k}-v2.png`), k + '_url'); }
}
export function migrateBrand() {
  fixLogoPaths();
  // sample names in the template gallery: Riya -> Vicky (once; admin edits made afterwards are left alone)
  if (!q.get(`SELECT 1 FROM settings WHERE key='migrated_vicky1'`)) {
    try { q.run(`UPDATE example_templates SET body=replace(body,'Riya','Vicky'), sample_values=replace(sample_values,'Riya','Vicky') WHERE body LIKE '%Riya%' OR sample_values LIKE '%Riya%'`); } catch { /* table is created by the app on start */ }
    q.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('migrated_vicky1', '"1"')`);
  }
  // the top bar used to show the support email; make the website's phone number the default there (once, only if nobody set one)
  if (!q.get(`SELECT 1 FROM settings WHERE key='migrated_helpphone1'`)) {
    const cur = q.get(`SELECT value FROM settings WHERE key='support_phone'`);
    if (!cur || !String(JSON.parse(cur.value || '""')).trim()) q.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('support_phone', ?)`, JSON.stringify('+91 95071 96648'));
    q.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('migrated_helpphone1', '"1"')`);
  }
  // v2: drop the old blue website colours saved by the first release so the green theme applies
  if (!q.get(`SELECT 1 FROM settings WHERE key='migrated_theme1'`)) {
    q.run(`DELETE FROM settings WHERE key IN ('site_bg','site_primary','site_accent','site_theme')`);
    q.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('migrated_theme1', '"1"')`);
  }
  if (q.get(`SELECT 1 FROM settings WHERE key='migrated_codeofx'`)) return;
  const fix = (t) => typeof t === 'string' ? t.replace(/BlueSky Agency/g, 'Code of X').replace(/BLUESKY AGENCY/g, 'CODE OF X').replace(/blueskyagency\.site/g, 'codeofx.com') : t;
  const touch = (table, cols, key) => { for (const r of q.all(`SELECT * FROM ${table}`)) { const next = cols.map((c) => fix(r[c])); if (cols.some((c, i) => next[i] !== r[c])) q.run(`UPDATE ${table} SET ${cols.map((c) => c + '=?').join(',')} WHERE ${key}=?`, ...next, r[key]); } };
  try { touch('site_pages', ['title', 'nav_label', 'content', 'meta_title', 'meta_description'], 'slug'); } catch {}
  try { touch('blog_posts', ['title', 'excerpt', 'content', 'author'], 'id'); } catch {}
  try { touch('settings', ['value'], 'key'); } catch {}
  q.run(`INSERT OR REPLACE INTO settings (key, value) VALUES ('migrated_codeofx', '"1"')`);
  // logo files changed too: point old defaults at the new ones
  for (const [k, v] of [['logo_url', '/brand/logo.png'], ['mark_url', '/brand/mark.png'], ['favicon_url', '/brand/favicon.png']]) {
    const r = q.get(`SELECT value FROM settings WHERE key=?`, k);
    if (r && /logo\.svg|^""$/.test(r.value || '')) q.run('UPDATE settings SET value=? WHERE key=?', JSON.stringify(v), k);
  }
}
