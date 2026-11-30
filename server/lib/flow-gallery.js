/**
 * The ready-made Flow Builder gallery: 72 automations across industries. Each line is
 * title | card tagline | badge | what it does | tags | three highlights (icon:label) | kind | industry | api
 * and `buildFlow` turns it into a real, editable flow: menu → details → questions → confirmation → team hand-over.
 */
import { q } from './db.js';
import { now, parseJson } from './util.js';
import { cleanGraph, stepsToGraph } from './flowgraph.js';

export const INDUSTRIES = { EC: 'Ecommerce', HC: 'Healthcare', RE: 'Real Estate', ED: 'Education', FN: 'Finance', FD: 'Food & Grocery', SV: 'Services', BF: 'Beauty & Fitness', TH: 'Travel & Hotels', NG: 'NGO', HR: 'HR & Jobs', AU: 'Automotive', EN: 'Entertainment', IT: 'IT & Support', SL: 'Sales & Leads' };
const ICON_FIX = { cut: 'content_cut', calendar_check: 'event_available', hand_meal: 'restaurant', Handshake: 'handshake', Api: 'api', sprint: 'bolt' };

const RAW = `
Tech Support Assistant|Resolve customer issues faster|Support|Handles IT support queries, bug reports and quick fixes|IT,Technology,Support|support_agent:Live support,bug_report:Report issue,settings_suggest:Quick fix|S|IT|
Real Estate Helper|Improve buyer engagement|High impact|Helps buyers search properties, shortlist and ask for a callback|Property,Real Estate|home:Property search,search:Shortlist,call:Callback|L|RE|
Real Estate Virtual Tour|Better property discovery|Useful|Lets buyers browse listings and book a virtual tour|Real Estate,Tour|apartment:Property list,videocam:Virtual tour,calendar_month:Book slot|B|RE|
Recruitment Job Bot|Faster candidate screening|Essential|Collects candidate details and applications for open roles|Recruitment,Hiring|assignment_ind:Job roles,upload_file:Share resume,checklist:Screening|G|HR|
Recruitment Job Bot API|Automate hiring intake|Hire|Hiring intake that can check application status through your API|Recruitment,Jobs,API|work:Job openings,description:Apply now,cloud_sync:Status check|G|HR|api
Society Waste Management|Faster civic resolution|Essential|Pickup requests and complaint tracking for a society|Waste,Society,Community|recycling:Waste pickup,report_problem:Complaints,schedule:Schedule|S|SV|
Society Waste Management API|Faster civic resolution|Essential|Pickup requests and complaints, connected to your system through an API|Waste,Civic,API|recycling:Waste pickup,report_problem:Complaints,schedule:Schedule|S|SV|api
Doctor Appointment API|Easy patient scheduling|Care|Real-time doctor slots and bookings through your API|Doctor,Healthcare,API|medical_services:Doctor slots,event_available:Appointments,notifications:Reminders|B|HC|api
Doctor Appointment|More appointments, less calling|High impact|Simple doctor booking without any API|Doctor,Clinic,Booking|event_available:Book visit,person_search:Find doctor,schedule:Pick time|B|HC|
Order Tracking API|Keeps customers informed|Assistant|Live order status for customers, fetched from your API|Ecommerce,Order,Tracking|share_location:Live tracking,handshake:Reliable,sprint:Quick answers|T|EC|api
Grocery Subscription|Regular grocery plans|Daily|Manage weekly and monthly grocery subscriptions|Grocery,Subscription,Meal|shopping_cart:Weekly plans,home:Delivery slots,schedule:Easy reorder|O|FD|
Gaming Console Sale or Rent|Buy or rent consoles|Assistant|Shows consoles to buy or rent and takes enquiries|Gaming,Console,Rent|sports_esports:Buy consoles,shopping_bag:Rent options,swap_horiz:Quick deals|O|EN|
Gym Membership|Gym join help|Essential|Explains gym plans and signs members up|Gym,Fitness,Join|fitness_center:Membership plans,info:Join info,calendar_month:Training add-ons|L|BF|
Lost Item Claim|Lost item help|Useful|Files and tracks lost item claims|Lost,Claim,Item|report_problem:Log claim,search:Track status,assignment:Report issue|C|SV|
Driver Onboarding|Driver sign-up|Useful|Helps new drivers register and submit documents|Driver,Onboard,Signup|directions_car:Register driver,how_to_reg:Verify docs,verified:Start onboarding|G|AU|
Freelancer Pricing Bot|Price estimates in minutes|Helpful|Collects requirements and gives a quick price estimate|Freelance,Pricing,Quote|request_quote:Get quote,work:Share rates,calculate:Service menu|Q|SV|
NGO Volunteer Onboarding|Join as a volunteer|Essential|Volunteer registration and introduction|NGO,Volunteer,Signup|volunteer_activism:Sign up,groups:Roles info,how_to_reg:Schedule intro|G|NG|
NGO Fund Raiser|Support fundraising|Assistant|Shares causes and collects donation pledges|NGO,Fundraising,Donor|campaign:Raise funds,favorite:Share causes,redeem:Collect pledges|L|NG|
Pet Day Care|Book pet daycare slots|Assistant|Your pet's day care assistant for stays and add-ons|Pet,Daycare,Stay|pets:Book stay,hotel:Pick add-ons,event_available:Choose slot|B|SV|
Flash Sale Handler|Handle flash sale rush|Assistant|Manages flash sale requests and stock alerts|Flash,Sale,Offers|bolt:Limited deals,local_offer:Fast checkout,shopping_cart:Stock alert|O|EC|
Talk to Influencer|Influencer chat|Assistant|Connects fans and brands with an influencer|Influencer,Chat,Contact|person:Connect chat,chat:Send queries,send:Get reply|L|SL|
Loan Qualifier Bot|Check loan eligibility|Finance|Checks basic loan eligibility and lists documents|Loan,Finance|account_balance:Eligibility check,check_circle:Document list,insights:Pre-approval|F|FN|
Tiffin Scheduler Bot|Manage tiffin schedule|Effective|Subscribe, pause and manage tiffin deliveries|Tiffin,Subscription|restaurant:Subscription setup,schedule:Pause or manage,home:Delivery slots|O|FD|
Home Appliance AMC|Appliance care plans|Care|Sells AMC plans and schedules service visits|AMC,Appliance|build:AMC plans,receipt:Schedule visit,event_available:Renewal reminders|B|SV|
Trial Pack Bot|Let customers try first|Try|Takes orders for trial and sample packs|Trial,Sample|inventory:Trial options,shopping_bag:Sample order,local_offer:Promo apply|O|EC|
Distributor Enquiry Bot|Distributor stock enquiries|Stock|Answers distributor stock and supplier questions|Distributor,Stock|inventory_2:SKU search,warehouse:Stock check,info:Supplier info|L|SL|
Bulk Gifting Bot|Corporate and bulk gifting|Gift|Shows gifting options and collects bulk quote requests|Gifting,Bulk|redeem:Catalogue view,collections_bookmark:Quantity options,inventory:Quote request|Q|EC|
Return Eligibility Checker|Check return status|Check|Checks if an order can be returned and what to do next|Return,Eligibility|assignment:Check returns,check_circle:Eligibility rules,update:Next steps|S|EC|
Warranty Registration Bot|Register product warranty|Secure|Registers warranties and explains how to claim|Warranty,Register|verified:Register product,receipt_long:Record warranty,inventory:Claim steps|C|EC|
Order Modification Bot|Change an order|Assistant|Lets customers change order details before dispatch|Order,Change|update:Update order,shopping_bag:Confirm change,edit:Edit details|S|EC|
B2B Bulk Lead Collector|Capture B2B leads|Lead|Captures business requirements for your sales team|B2B,Lead|business_center:Lead capture,inventory:Requirement,request_quote:Sales follow-up|L|SL|
Sleep Quality Tracker|Log sleep and get tips|Rest|Logs sleep habits and shares simple tips|Sleep,Health|bedtime:Sleep log,insights:Trend insights,health_and_safety:Tips and advice|H|HC|
Winback Recovery Bot|Bring old customers back|Revive|Re-engages inactive customers with offers|Winback,Retention|refresh:Re-engage,local_offer:Special deals,loyalty:Track response|L|EC|
User Satisfaction Bot|Collect quick ratings|Rate|Collects a rating and routes unhappy customers to your team|Rating,CSAT|sentiment_satisfied:Quick rating,thumb_up:Feedback capture,poll:Improve actions|K|EC|
Kids Store Helper|Suggest toys by age|Assistant|Suggests toys by age and skill|Kids,Toys|child_friendly:Age match,toys:Skill pick,recommend:Product guide|O|EC|
Candle Gift Bot|Order scented gifts|Assistant|Helps customers pick scents and gift sets|Candle,Gift|emoji_objects:Scent pick,redeem:Gift sets,shopping_bag:Promo offers|O|EC|
Tiffin Plan Guide|Pick a tiffin plan|High impact|Guides customers to the right tiffin plan|Tiffin,Meal|restaurant:Plan options,calendar_today:Schedule delivery,home:Meal prefs|O|FD|
Photo Print Desk|Print on demand|Useful|Takes photo print and frame orders|Photo,Print|print:Upload images,photo:Size options,collections:Frame add-ons|O|EC|
Boutique Design Bot|Explore outfit designs|Assistant|Shows designs and takes custom outfit requests|Boutique,Fashion|style:Browse styles,brush:Customise,shopping_bag:Request quote|Q|EC|
Tailor Service Desk|Book stitching slots|Assistant|Books stitching, measurements and pickup|Tailor,Stitch|checkroom:Stitch booking,content_cut:Measurement,event_available:Pickup option|B|SV|
Kirana Order Bot|Order kirana items|Quick|Takes local grocery orders with delivery slots|Kirana,Grocery|shopping_cart:Local items,inventory:Cart build,home:Delivery slot|O|FD|
Freelancer Portfolio Bot|Show your services and work|Pro|Shows services and portfolio and collects enquiries|Portfolio,Freelancer|person:Show portfolio,work:Service list,build:Get quote|L|SV|
Investment Plan Bot|Pick an investment plan|Grow|Understands goals and risk and suggests plans|Invest,Finance|trending_up:Goal advice,insights:Risk match,account_balance:Plan picks|F|FN|
Pharmacy Bot|Order medicines easily|Essential|Takes prescription uploads and medicine orders|Medicine,Prescription|medication:Upload prescription,upload_file:Check stock,shopping_cart:Place order|O|HC|
Society Helpdesk Bot|Log society issues|Help|Logs complaints and tracks their status|Society,Helpdesk|apartment:Log complaints,report_problem:Track status,support:Assign teams|S|SV|
Laundry Pickup Bot|Book laundry pickup|Assistant|Books pickup and delivery for laundry|Laundry,Pickup|local_laundry_service:Pickup booking,schedule:Service types,home:Delivery ETA|B|SV|
B2B Bulk Order Enquiry|Capture bulk enquiries|Prime|Captures quantity and requirement for bulk orders|B2B,Bulk,Leads|business_center:MOQ capture,inventory_2:Stock needs,request_quote:Quote request|Q|SL|
Jewellery Gift Selector|Pick jewellery gifts|Assistant|Helps customers choose jewellery by style and budget|Jewellery,Gift|diamond:Style picks,redeem:Budget options,shopping_bag:Gift wrap|O|EC|
Blood Donation Registration|Register as a donor|Essential|Registers blood donors and matches blood groups|Blood,Donation|bloodtype:Donor signup,medical_services:Match groups,favorite:Schedule drive|G|NG|
NGO Donor Engagement Bot|Keep donors engaged|Hope|Shares campaign updates and donation options|NGO,Donor|volunteer_activism:Campaign updates,favorite:Donation flows,campaign:Donor care|L|NG|
Tax Helper|Know your filings|Assistant|Explains filings, due dates and compliance tips|Tax,Compliance|gavel:Filing guide,check_circle:Due dates,assignment:Compliance tips|F|FN|
Medical Symptoms Flow|Simple symptom guide|Essential|Gives general guidance on symptoms and when to see a doctor|Medical,Symptoms|healing:Symptom triage,info:Advice steps,medical_services:Seek care|H|HC|
Event Budget Planner|Estimate event cost|Plan|Collects event details and estimates a budget|Event,Budget|calculate:Cost estimate,event:Line items,receipt:Budget summary|Q|SV|
Hotel Upsell Bot|Upgrade the stay|Elite|Suggests room upgrades and add-ons to guests|Hotel,Upsell,Rooms|room_service:Room upgrades,star:Premium add-ons,local_offer:Offers|O|TH|
HR Helpdesk|Resolve HR queries|Assist|Answers employee HR queries and tracks cases|HR,Helpdesk,Employee|support_agent:HR answers,assignment:Case tracking,info:Policy info|S|HR|
HR Helpdesk API|Fetch HR data instantly|Sync|HR helpdesk that reads live records through your API|HR,API,Data|api:Live data,support_agent:HR checks,verified:Verified records|S|HR|api
Production and Crew Finder|Find the right crew|Unit|Matches crew and roles to production needs|Crew,Film,Hire|movie_creation:Crew matching,groups:Role shortlist,work:Quick hire|L|EN|
Art and DIY Workshop Selector|Book art workshops|Create|Picks a workshop and reserves a seat|Art,Workshop,DIY|brush:Pick workshops,palette:Materials list,event_available:Reserve seat|B|ED|
Gaming Arena Slot Booking|Book gaming sessions|Useful|Reserves gaming sessions and slots|Gaming,Arena,Slots|sports_esports:Reserve slots,event:Availability,timelapse:Session timers|B|EN|
Home Cleaning and Sanitization|Pick cleaning type and time|Assistant|Books home cleaning and sanitization|Cleaning,Home,Sanitize|cleaning_services:Book cleaning,schedule:Choose slot,home_work:Service add-ons|B|SV|
Pet Grooming Scheduler|Book pet grooming|Assistant|Books grooming slots, with optional API availability|Pet,Grooming,Care|event_available:Slot availability,pets:Quick bookings,spa:Care add-ons|B|SV|api
Flower and Bouquet Ordering|Order fresh flowers|Bloom|Orders flowers and bouquets with timed delivery|Flowers,Bouquet,Gift|local_florist:Easy ordering,schedule:Timed delivery,redeem:Gift upsell|O|EC|
Custom Cake Booking|Custom cake orders|High impact|Books custom cakes with a delivery slot|Cake,Custom,Order|cake:Fast orders,schedule:Slot booking,redeem:Loyalty rewards|O|FD|
Box Ground Booking|Book sports grounds|Assist|Reserves box cricket and sports grounds|Booking,Slots,Reservations|event_available:Fast slot booking,sports_soccer:Many sports,payment:Easy payments|B|EN|
Nail Art Studio Booker|Book nails and beauty|Essential|Books manicure, pedicure and nail art|Beauty,Manicure,Pedicure|event_available:Faster bookings,local_offer:Upsell add-ons,timer:Fewer no-shows|B|BF|
Trip Planner|Plan trips, get quotes|Assistant|Collects trip details and prepares a travel quote|Travel,Trip,Planner|flight:Transport options,local_offer:Quick quotes,place:Trip ideas|Q|TH|
Vehicle Service Booker|Fast service scheduling|Assistant|Schedules vehicle service appointments|Service,Car,Vehicles|schedule:Quick booking,build:Service types,hourglass_bottom:Less waiting|B|AU|
Syllabus Checker|Instant syllabus lookup|Helpful|Shares syllabus details for any subject|Syllabus,Exams,Subjects|menu_book:Subject lookup,fact_check:Topic clarity,picture_as_pdf:PDF access|I|ED|
Review Assistant|Collect customer reviews|Essential|Collects reviews and handles unhappy customers|Review,Ecommerce|star:Collect reviews,sentiment_satisfied:Happy customers,support_agent:Fix issues|K|EC|
Fee Desk API|Instant fee status|Useful|Fee amount and due date, fetched from your API|Education,Fees,Finance|bolt:Quick fee check,event_available:Deadline alert,call:Fewer calls|T|ED|api
Restaurant Reservation|Table booking made easy|Essential|Books tables and notes dietary needs for the chef|Restaurant,Booking|event_available:Confirmed booking,sentiment_satisfied:Happy guests,restaurant:Dietary notes|B|FD|
Order Tracking Ecom|Quick order answers|Essential|Answers order tracking questions without your team|Order,Tracking,Ecommerce|local_shipping:Status in seconds,assignment_turned_in:Fewer tickets,sentiment_satisfied:Happy customers|T|EC|
`.trim().split('\n');

/* what each kind of flow asks, and how it ends */
const KINDS = {
  B: { emoji: '📅', intro: (L) => `*${L}* 📅\n\nHappy to help! Share a few details and we will confirm your booking.`,
    qs: [['name', 'May I have your full name?'], ['date', 'Which date works for you? (for example 5 Dec)', 'date'], ['time', 'What time suits you best? (for example 4 PM)']],
    done: (L) => `✅ Thank you {{name}}! We have noted your request for *${L}* on {{date}} at {{time}}. {{business_name}} will confirm shortly.` },
  O: { intro: (L) => `*${L}* 🛒\n\nGreat choice! Tell us what you need and we will take your order.`,
    qs: [['item', 'What would you like to order? Please write the item or plan.'], ['quantity', 'How many do you need?', 'number'], ['address', 'Where should we deliver it? Please send your full address.', 'address']],
    done: (L) => `✅ Order request received!\n\n*Item:* {{item}}\n*Quantity:* {{quantity}}\n*Deliver to:* {{address}}\n\n{{business_name}} will confirm the price and delivery time shortly.` },
  L: { intro: (L) => `*${L}* ✨\n\nThanks for your interest in {{business_name}}. Let us note a few details so the right person can reach you.`,
    qs: [['name', 'May I have your name?'], ['need', 'In one line, what are you looking for?'], ['call_time', 'When is the best time to call you?']],
    done: (L) => `Thank you {{name}}! 🙌 We have noted: *${L}*.\nSomeone from {{business_name}} will contact you around {{call_time}}.` },
  Q: { intro: (L) => `*${L}* 💬\n\nWe can prepare a quote for you. Please answer 3 quick questions.`,
    qs: [['need', 'What do you need a quote for? Please give a short description.'], ['budget', 'What is your approximate budget?'], ['name', 'Your name, please?']],
    done: (L) => `Thanks {{name}}! ✅ We have your requirement for *${L}*:\n"{{need}}" (budget: {{budget}}).\nOur team will send you a quote soon.` },
  S: { intro: (L) => `*${L}* 🛠️\n\nSorry for the trouble. Tell us what happened and we will sort it out.`,
    qs: [['issue', 'Please describe the issue in a line or two.'], ['reference', 'Any order, flat or reference number? (type NA if none)'], ['contact', 'Which mobile number can we call you on?', 'phone']],
    done: (L) => `✅ Request logged for *${L}*.\n\n*Issue:* {{issue}}\n*Reference:* {{reference}}\n\nOur team will get back to you on {{contact}} as soon as possible.` },
  G: { intro: (L) => `*${L}* 📝\n\nLet us get you registered. It takes less than a minute.`,
    qs: [['name', 'What is your full name?'], ['city', 'Which city are you in?'], ['email', 'Your email address?', 'email']],
    done: (L) => `🎉 You are registered, {{name}}!\n\nWe have saved your details for *${L}*. {{business_name}} will contact you on {{email}} with the next steps.` },
  C: { intro: (L) => `*${L}* 📋\n\nWe will log this right away. Please share the details.`,
    qs: [['details', 'Please describe it with as many details as you can (item, colour, model, anything useful).'], ['place', 'Where and when did this happen / where was it bought?'], ['phone', 'Your contact number?', 'phone']],
    done: (L) => `✅ We have logged your *${L}* request.\n\n*Details:* {{details}}\n*Place / date:* {{place}}\n\nWe will contact you on {{phone}}.` },
  T: { intro: (L) => `*${L}* 📦\n\nShare your reference number and we will check it for you.`,
    qs: [['reference', 'Please type your order / reference number.']],
    done: (L) => `Thank you! 🔎 We are checking *{{reference}}* for *${L}* and will update you right here shortly.` },
  F: { intro: (L) => `*${L}* 💼\n\nAnswer a few quick questions and our advisor will guide you. This is general information, not financial advice.`,
    qs: [['goal', 'What do you want to achieve? (for example a loan of 5 lakh, tax filing, saving for a goal)'], ['income', 'What is your approximate monthly income?'], ['city', 'Which city are you in?']],
    done: (L) => `Thank you! 🙏 We have noted *${L}*:\n\n*Goal:* {{goal}}\n*Income:* {{income}}\n*City:* {{city}}\n\nAn advisor from {{business_name}} will call you with next steps.` },
  H: { intro: (L) => `*${L}* 🩺\n\nI can share general guidance. This is *not* medical advice: for emergencies please call your local emergency number or visit a doctor.`,
    qs: [['symptom', 'What is the main thing you want to track or ask about?'], ['since', 'Since when? (for example 2 days)']],
    done: (L) => `Thanks for sharing. 💙 We noted: *{{symptom}}* (since {{since}}).\n\nPlease rest, stay hydrated and see a doctor if it gets worse or lasts more than a few days. {{business_name}}'s team can also talk to you.` },
  I: { intro: (L) => `*${L}* ℹ️\n\nTell us the topic you want to know about and we will share the details.`,
    qs: [['topic', 'Which subject or topic do you want details for?'], ['contact', 'Where should we send the details? (email or mobile number)']],
    done: (L) => `Thanks! 📚 We will send the *${L}* details for "{{topic}}" to {{contact}} shortly.` },
};

const clean = (s) => String(s).replace(/\.$/, '');
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const STOP = /\b(bot|api|helper|assistant|desk|checker|handler|planner|booker|selector|finder|flow|and|the)\b/gi;

/** Build one flow graph from a gallery line. */
export function buildFlow(spec) {
  const nodes = [], edges = [];
  let n = 0;
  const id = () => `n${++n}`;
  const add = (node) => { nodes.push(node); return node; };
  const link = (from, port, to) => edges.push({ from, port, to });
  const labels = spec.perks.map((p) => p.label);
  const btn = (i, title) => ({ id: `b${i}`, title: title.slice(0, 20) });
  const team = add({ id: id(), type: 'intervention', x: 1900, y: 160, text: 'Connecting you with our team at {{business_name}}. 🙏 Someone will reply here shortly.' });

  if (spec.kind === 'K') { // rating list → thank you, or find out what went wrong
    const start = add({ id: id(), type: 'list', x: 0, y: 120, text: `Hi {{first_name}}! 👋 Thank you for choosing *{{business_name}}*.\n\nHow was your experience?`, button_label: 'Rate us', sections: [{ title: 'Your rating', rows: [
      { id: 'r1', title: 'Excellent', description: 'Loved it' }, { id: 'r2', title: 'Good', description: 'Mostly happy' }, { id: 'r3', title: 'Okay', description: 'Could be better' }, { id: 'r4', title: 'Poor', description: 'Not happy' }] }] });
    const thanks = add({ id: id(), type: 'text', x: 420, y: 0, text: 'That is wonderful to hear! 🌟 Thank you.\n\nIf you have a minute, a short review helps us a lot. Is there anything else we can do?', buttons: [btn(1, 'All good'), btn(2, 'Talk to team')] });
    const tag1 = add({ id: id(), type: 'add_tag', x: 420, y: 330, tag: `${slug(spec.title)}-happy` });
    const ask = add({ id: id(), type: 'question', x: 840, y: 330, text: 'We are sorry it was not perfect. 🙏 What went wrong? Please tell us in a line or two.', attr: 'feedback', format: 'any', invalid_text: '' });
    const tag2 = add({ id: id(), type: 'add_tag', x: 1260, y: 330, tag: 'needs-attention' });
    const sorry = add({ id: id(), type: 'text', x: 1580, y: 330, text: 'Thank you for telling us: "{{feedback}}". We will fix this. Would you like our team to call you?', buttons: [btn(1, 'Yes, call me'), btn(2, 'No, thanks')] });
    const bye = add({ id: id(), type: 'text', x: 1900, y: 460, text: 'Thank you for your time. We appreciate it! 🙏' });
    link('start', 'out', start.id); link(start.id, 'r1', tag1.id); link(start.id, 'r2', tag1.id); link(start.id, 'r3', ask.id); link(start.id, 'r4', ask.id);
    link(tag1.id, 'out', thanks.id); link(thanks.id, 'b1', bye.id); link(thanks.id, 'b2', team.id);
    link(ask.id, 'out', tag2.id); link(tag2.id, 'out', sorry.id); link(sorry.id, 'b1', team.id); link(sorry.id, 'b2', bye.id);
  } else {
    const K = KINDS[spec.kind];
    const start = add({ id: id(), type: 'text', x: 0, y: 330, text: `Hi {{first_name}}! 👋 Welcome to *{{business_name}}*.\n\n${clean(spec.description)}.\n\nWhat would you like to do?`, buttons: labels.map((l, i) => btn(i + 1, l)) });
    link('start', 'out', start.id);
    labels.forEach((L, i) => {
      const y = i * 400;
      const info = add({ id: id(), type: 'text', x: 420, y, text: K.intro(L), buttons: [btn(1, 'Continue'), btn(2, 'Main menu'), btn(3, 'Talk to team')] });
      link(start.id, `b${i + 1}`, info.id);
      let prev = null, x = 840;
      K.qs.forEach(([attr, text, format], qi) => {
        const qn = add({ id: id(), type: 'question', x, y: y + (qi % 2) * 40, text, attr, format: format || 'any', invalid_text: '' });
        if (!prev) link(info.id, 'b1', qn.id); else link(prev.id, 'out', qn.id);
        prev = qn; x += 400;
      });
      if (spec.api) {
        const api = add({ id: id(), type: 'api', x, y, method: 'GET', url: '', headers: '', body: '', saves: [], note: 'Add your API address here. Until then the flow continues without it.' });
        link(prev.id, 'out', api.id); prev = api; x += 400;
      }
      const tag = add({ id: id(), type: 'add_tag', x, y: y + 20, tag: `${slug(spec.title)}-${slug(L)}`.slice(0, 40) });
      link(prev.id, spec.api ? 'ok' : 'out', tag.id); if (spec.api) link(prev.id, 'error', tag.id);
      const done = add({ id: id(), type: 'text', x: x + 380, y, text: K.done(L), buttons: [btn(1, 'Main menu'), btn(2, 'Talk to team')] });
      link(tag.id, 'out', done.id); link(done.id, 'b1', start.id); link(done.id, 'b2', team.id);
      link(info.id, 'b2', start.id); link(info.id, 'b3', team.id);
    });
    team.x = 420 + 400 * (K.qs.length + (spec.api ? 1 : 0) + 3) + 380; team.y = 400 * labels.length + 40;
  }
  return cleanGraph({ nodes, edges }, { strict: true });
}

export function parseSpec(line, i) {
  const [title, tagline, badge, description, tags, perks, kind, ind, api] = line.split('|');
  return { n: i + 1, title, tagline, badge, description, tags: tags.split(','), perks: perks.split(',').map((p) => { const [icon, label] = p.split(':'); return { icon: ICON_FIX[icon] || icon, label }; }), kind, category: INDUSTRIES[ind], api: api === 'api' };
}
const keywords = (s) => [...new Set([s.title.replace(STOP, '').replace(/\s+/g, ' ').trim().toLowerCase(), s.tags[0].toLowerCase(), s.perks[0].label.toLowerCase()].filter((k) => k.length > 2))].join(', ');

export const GALLERY = RAW.map(parseSpec);

export function seedFlowGallery() {
  if (q.get(`SELECT 1 FROM settings WHERE key='migrated_flowgallery1'`)) return;
  const t = now();
  // the original 4 simple automations become graphs too, so everything opens in the builder
  for (const r of q.all('SELECT id, steps FROM example_flows WHERE graph IS NULL')) q.run(`UPDATE example_flows SET graph=?, category='General', badge='Starter' WHERE id=?`, JSON.stringify(stepsToGraph(parseJson(r.steps, []))), r.id);
  q.run(`UPDATE example_flows SET sort_order=sort_order+500 WHERE category='General' AND sort_order<100`); // the 4 simple starters come after the big gallery
  GALLERY.forEach((s) => {
    const slg = `gallery-${slug(s.title)}`;
    if (q.get('SELECT 1 FROM example_flows WHERE slug=?', slg)) return;
    q.run('INSERT INTO example_flows(slug,title,description,trigger_type,trigger_value,steps,graph,category,badge,tagline,tags,perks,sort_order,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)',
      slg, s.title, s.description, 'keyword', keywords(s), '[]', JSON.stringify(buildFlow(s)), s.category, s.badge, s.tagline, JSON.stringify(s.tags), JSON.stringify(s.perks), 100 + s.n, t, t);
  });
  q.run(`INSERT INTO settings(key,value) VALUES('migrated_flowgallery1','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
}
