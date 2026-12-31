/**
 * The public FAQ (`/faq`): its questions, grouped by who is asking, and the
 * helpers the page uses to render, search and mark them up.
 *
 * **Every answer is a thing the app does today, in the words its screens use**
 * ("My Shows", "What I Owe", "Add/Drop Classes") — the same rule as the welcome
 * email (`backend/welcome_email.py`). An answer that promises a screen nobody
 * can find is the first thing a reader learns not to trust, so when a screen
 * or a rule changes, the answer that describes it changes with it.
 *
 * An answer is a list of blocks: a string is a paragraph, an array of strings
 * a bulleted list. `[label](/path)` inside either is a link, and only a
 * same-site path — the test pins that.
 *
 * **Pressing something is written `{Tap}`** (`{tap}`, `{tapped}`, `{tapping}`…,
 * any form `TAP_WORDS` lists), in a question or an answer: the page says tap on
 * the mobile layout and click on the desktop one (`tapOrClick`), and the test
 * fails on a bare "tap" or "click".
 */

import { TAP_WORDS, tapOrClick, type LayoutMode, type TapWord } from './layout-mode';

export type FaqBlock = string | string[];

export interface FaqItem {
  /** The anchor — `/faq#{id}` opens this question. Never reuse or rename one;
   *  people share these links. */
  id: string;
  q: string;
  a: FaqBlock[];
}

export interface FaqCategory {
  id: string;
  title: string;
  icon: string;
  blurb: string;
  items: FaqItem[];
}

export const FAQ_CATEGORIES: FaqCategory[] = [
  {
    id: 'about',
    title: 'About GaitDesk',
    icon: '🐴',
    blurb: 'What GaitDesk is, and what it is not.',
    items: [
      {
        id: 'what-is-gaitdesk',
        q: 'What is GaitDesk?',
        a: [
          'GaitDesk runs the paperwork side of ranch and western pleasure horse shows. Exhibitors sign up and enter classes online, the show office works the registration desk and the bills, scribes record what the judge calls, and results go up live for everyone to follow.',
        ],
      },
      {
        id: 'need-an-account',
        q: 'Do I need an account?',
        a: [
          'Not to follow a show. Class schedules, results, patterns, show bills and high-point standings are open to everyone, with no sign-in.',
          'You need an account to enter a show, or to work one as show staff.',
        ],
      },
      {
        id: 'does-gaitdesk-judge',
        q: 'Does GaitDesk judge the classes?',
        a: [
          'No. Judges judge. A scribe records what the judge calls — placings, or the maneuver scores and penalties on a judge\'s card — and GaitDesk adds the card up. It never decides what a maneuver is worth or which penalty applies.',
          'GaitDesk does not replace an association\'s own rules or its review of results.',
        ],
      },
      {
        id: 'phone',
        q: 'Can I use GaitDesk on my phone?',
        a: [
          'Yes. GaitDesk is built for a phone at the rail or in the barn aisle. Most phones also let you add it to your home screen from the browser\'s Share or menu button, so it opens like an app.',
        ],
      },
      {
        id: 'associations',
        q: 'Which associations does GaitDesk work with?',
        a: [
          'Shows on GaitDesk may be approved by a breed association such as APHA or AQHA, sanctioned by clubs, or run as open shows. GaitDesk doesn\'t apply any association\'s rule book: each show organization chooses which rules GaitDesk enforces, and the association\'s own rules always govern.',
        ],
      },
      {
        id: 'contact-gaitdesk',
        q: 'How do I contact GaitDesk?',
        a: [
          'Use the [contact form](/contact) — you don\'t need an account. We reply by email.',
          'For anything about a particular show — entries, stalls, a bill or a result — message that show\'s office instead: open the show and choose Message the Show Office.',
        ],
      },
    ],
  },
  {
    id: 'spectators',
    title: 'Spectators & Fans',
    icon: '👀',
    blurb: 'Following a show from the rail, the stands or home.',
    items: [
      {
        id: 'find-a-show',
        q: 'How do I find a show?',
        a: [
          'Start from the [home page](/). [Active Shows](/shows/active) are running now, [Upcoming Shows](/shows/upcoming) are open for sign-up, and [Past Shows](/shows/past) keep their results. Upcoming and past shows can be searched by name, venue, show type and date.',
        ],
      },
      {
        id: 'live-results',
        q: 'How do I follow results live?',
        a: [
          'Open the show and choose Results. Each class appears with its placings as soon as it is posted.',
          'Results stay private while they are being entered, so a class can finish in the arena a few minutes before its placings go up.',
        ],
      },
      {
        id: 'find-a-rider',
        q: 'How do I find one rider\'s or one horse\'s results?',
        a: [
          'On a show\'s Results page, filter by Name, Back #, Horse or Class. Every box you fill in has to match the same placing, so a rider\'s name and a horse together find that pair.',
          'A back number matches the whole number: 14 won\'t find 142.',
        ],
      },
      {
        id: 'class-schedule',
        q: 'Where is the class schedule?',
        a: [
          'Choose Class Schedule on the show\'s page. It lists each day\'s classes ring by ring. Open a class to see who is entered: back number, horse, rider, owner, sire and dam.',
          'Placings are on the Results page, not the schedule.',
        ],
      },
      {
        id: 'schedule-badges',
        q: 'What do "In the ring", "Up next" and "Done" mean?',
        a: [
          'They come from the in-gate as the show runs:',
          [
            'In the ring — the gate has started the class. When classes run together, more than one can be in the ring at once.',
            'Up next — the next class in that ring.',
            'Done — the gate has finished the class, or its results are posted.',
          ],
        ],
      },
      {
        id: 'favorites',
        q: 'Can I keep track of just the classes I care about?',
        a: [
          'Yes. {Tap} the star beside a class on the schedule, then use ★ Favorites to show only the classes you starred.',
          'Stars are saved on your device, not to an account. They\'ll be there next time on the same phone or browser, but not on a different one.',
        ],
      },
      {
        id: 'patterns',
        q: 'Where can I see the patterns?',
        a: [
          'Choose Patterns on the show\'s page to view or download every pattern the show has posted. Patterns often arrive in the days before a show, so check back if one isn\'t up yet.',
        ],
      },
      {
        id: 'high-point',
        q: 'How do high-point standings work?',
        a: [
          'At a show that runs high point, the Leaderboard ranks horses and riders by the points they\'ve earned in posted classes, using the points chart the show chose. The chart is on the same page, under How points are earned.',
          'Some shows also belong to a season circuit, with standings added up across every show in it.',
        ],
      },
      {
        id: 'show-bill',
        q: 'What is the show bill?',
        a: [
          'The show\'s published program: its judges, classes, schedule and fees. Choose Show Bill on the show\'s page. Some shows post their own printed bill, with a button to download it.',
        ],
      },
      {
        id: 'arena-qr-code',
        q: 'What is the QR code on the arena screen for?',
        a: [
          'It opens the show\'s Results page on your phone, so you can look up any placing without typing anything.',
        ],
      },
      {
        id: 'contact-a-show',
        q: 'How do I contact a show?',
        a: [
          'Choose Message the Show Office on the show\'s page. You don\'t need an account. Your message goes to that show\'s office, and they reply by email, so double-check the address you give.',
          'GaitDesk doesn\'t run the shows listed here; each show\'s own office answers questions about it. To reach GaitDesk itself, use the [contact form](/contact).',
        ],
      },
      {
        id: 'placing-changed',
        q: 'Why did a placing change after it was posted?',
        a: [
          'The show office can correct a posted result — a typing mistake, say, or a call the judge revised. Every change to a posted result is kept in the show\'s audit history.',
        ],
      },
    ],
  },
  {
    id: 'exhibitors',
    title: 'Exhibitors',
    icon: '🏇',
    blurb: 'Signing up, entering classes, horses, back numbers and your bill.',
    items: [
      {
        id: 'create-account',
        q: 'How do I create an account?',
        a: [
          '[Create an exhibitor account](/register) with your name, email and a password. GaitDesk then asks for your details, your association memberships and your horses, one step at a time. Skip any step and finish it later under [My Account](/profile). If you start from a show\'s sign-up button instead, you\'ll come straight back to that show at the end.',
        ],
      },
      {
        id: 'enter-a-show',
        q: 'How do I enter a show?',
        a: [
          'Open the show from [Upcoming Shows](/shows/upcoming) and choose Sign up. Registration runs in order:',
          [
            'Your details — contact information, date of birth, an emergency contact, and at least one horse.',
            'Stalls, shavings and camping — at shows that sell them.',
            'Your classes and back number — on a page of their own, which you can come back to as often as you like.',
          ],
        ],
      },
      {
        id: 'date-of-birth',
        q: 'Why does registration ask for my date of birth?',
        a: [
          'Youth and age divisions are decided by it, and nobody at the show office can look it up for you.',
          'Exhibitors under 18 on the first day of the show also need a parent or guardian\'s name and phone number.',
        ],
      },
      {
        id: 'details-per-show',
        q: 'If I change my details while registering, does my profile change too?',
        a: [
          'No. Your profile fills in each registration for you, but what you change during one show\'s registration stays with that show. To change what future registrations start with, update [My Account](/profile).',
        ],
      },
      {
        id: 'add-horses',
        q: 'How do I add my horses?',
        a: [
          'Under [My Account](/profile?tab=horses), open My Horses and add each horse by its registered name. Upload its papers — registration, Coggins, health certificate — so the show office can check them before you reach the desk.',
        ],
      },
      {
        id: 'someone-elses-horse',
        q: 'I show a horse somebody else owns. How do I add it?',
        a: [
          'Search for the horse and ask to link it. If its owner is on GaitDesk, they approve the request before the horse appears on your profile. You\'re given the approval link to send them yourself, in case the email doesn\'t arrive.',
          'If the owner can\'t be reached through GaitDesk, the show office can add the horse for you at the desk.',
        ],
      },
      {
        id: 'co-own-a-horse',
        q: 'Two of us own a horse together. How do I show that?',
        a: [
          'One of you is the horse\'s owner on GaitDesk. That person opens the horse under [My Account](/profile?tab=horses), chooses People and invites the other as a rider. Once they accept, tick Co-owns this horse beside their name. You can also say how they are related to you.',
          'Shows you enter see both names. It is a record only: the horse\'s details and papers stay with the owner to change.',
        ],
      },
      {
        id: 'find-a-trainer',
        q: 'How do I find a trainer?',
        a: [
          'Open the [Trainer Registry](/trainers) and enter your zip code, or choose Use my location, to see trainers near you — featured trainers first, nearest first. You can also search by name, barn, town or discipline.',
          'Message a trainer with the Contact Trainer button on their listing. It goes to their GaitDesk inbox, and they reply to the email address you give. GaitDesk doesn\'t book or vet trainers.',
        ],
      },
      {
        id: 'transfer-a-horse',
        q: 'I sold my horse. How do I transfer it?',
        a: [
          'Open the horse under [My Account](/profile?tab=horses) and transfer it to the new owner. They need a GaitDesk account, and the horse moves once they accept. An unanswered request expires after 30 days.',
        ],
      },
      {
        id: 'paperwork-before-entering',
        q: 'Do I need my Coggins and memberships on file before I can enter?',
        a: [
          'No. Missing or expiring health papers and association memberships are flagged for the show office, never used to refuse your entry. Bring them to the show and the office will check them at the desk.',
          'Uploading papers and adding your memberships ahead of time saves you a stop at the counter.',
        ],
      },
      {
        id: 'membership-card',
        q: 'What is the difference between my membership and my Rider Card or Skill Level?',
        a: [
          'Your membership is what makes you a member, such as an Individual or a Youth membership. A Rider Card or a Skill Level goes on top of it and says which classes you may show in. Each association has its own name for it, and GaitDesk uses that name: APHA calls it a Rider Card, AQHA a Skill Level.',
          'You have one with each association, so picking another one replaces it. Where the association has a list you pick from it, so the show office sees the exact one: an APHA Amateur Walk-Trot, not just Amateur. Where it has none, you can type yours in. It is optional, because plenty of shows don\'t ask for one: an open show, or grade horses.',
          'AQHA\'s Rookie, Level 1 and Level 2 work differently. You answer those class by class, Yes or No, under [My Account](/profile?tab=memberships) or when you enter a class that needs one.',
          'To change or remove the one on your membership, open the membership under [My Account](/profile?tab=memberships) and press Change beside it.',
        ],
      },
      {
        id: 'membership-number',
        q: 'My association doesn\'t give its members a number. What do I put for the membership ID?',
        a: [
          'Leave it blank. WSCA, MNSPHC and the saddle clubs don\'t number their members, so with those the membership ID is optional and the show office sees you as a member without one. If you typed something in just to get past the box, open the membership under [My Account](/profile?tab=memberships), press Change and clear it.',
          'The breed associations each give you a number, so with those the ID is needed.',
        ],
      },
      {
        id: 'joint-membership',
        q: 'I\'m on my spouse\'s membership and have none of my own. What do I enter?',
        a: [
          'Make your own GaitDesk account, add the membership under [My Account](/profile?tab=memberships) and turn on Joint Membership. Leave Primary Member off and enter the primary member\'s membership number, not a Rider Card number.',
          'The primary member has to have that number on their own GaitDesk profile first. When GaitDesk finds it, press Send request. They get an email, sign in and accept, and the membership is added to your profile.',
          'You don\'t give a type or an expiration date, because those are the primary member\'s. If you hold a Rider Card on the joint membership, add it there as usual. The show office sees that your membership is a joint one, and whose it is if they are at the show too.',
          'To show their horse, you also need to be a rider of it. The owner invites you from the horse\'s People tab.',
        ],
      },
      {
        id: 'card-year',
        q: 'Why does my Rider Card have a different expiry date from my membership?',
        a: [
          'Because many associations end the two on different days. APHA, PtHA and ApHC cards are good through December 31 of the year they are for, even when your membership runs into the next year. FQHR\'s cards run from the day each was issued. AQHA\'s Amateur and NRHA\'s Non Pro and Professional go with the membership, so those need no date of their own.',
          'Pick yours and the form asks for the right thing. When you renew it, open the membership under [My Account](/profile?tab=memberships), press Change beside it and give its new date.',
        ],
      },
      {
        id: 'life-membership',
        q: 'I have a life membership. What do I put for the expiry date?',
        a: [
          'Nothing. Tick Life beside the expiry date when you add the membership, or open one you already have and press Change. A life membership never lapses, and the show office sees it as one.',
          'One thing still has a date. Most Rider Cards, and AQHA\'s Amateur, have to be renewed even on a life membership, so give yours its own date.',
        ],
      },
      {
        id: 'back-number',
        q: 'How do I get a back number?',
        a: [
          'On your class registration page you can ask for a number. If nobody else at the show has it, it\'s yours straight away. You can ask until the show starts; after that, the office handles any change. If you sign up once a show is running, you get the lowest free number.',
          'Some shows number each horse rather than each rider. There, each of your horses wears its own number.',
        ],
      },
      {
        id: 'add-drop-classes',
        q: 'Can I add or scratch classes after I sign up?',
        a: [
          'Yes — choose Add/Drop Classes on the show\'s page. Once the show is running you can usually still enter or scratch a class until it starts. After that, and once its results are posted, only the show office can change it.',
          'Some shows stop class changes on a date they pick, and some have the show office make every class entry and scratch. There, ask the show office.',
        ],
      },
      {
        id: 'missed-deadline',
        q: 'I missed the online sign-up deadline. Can I still enter?',
        a: [
          'Each show sets the last day to sign up online, and some keep it open while the show is running. After it, the show\'s sign-up button becomes a message to the show office — ask them whether they are still taking entries.',
        ],
      },
      {
        id: 'championship-classes',
        q: 'Why can\'t I enter a championship or Grand & Reserve class?',
        a: [
          'You qualify for those by placing in other classes, so they can\'t be entered ahead of time. The show office enters the horses the judge calls back. The class picker says how many classes it left out and why.',
        ],
      },
      {
        id: 'two-horses-one-class',
        q: 'Can I show two horses in the same class?',
        a: [
          'Only in pattern classes, where each horse rides its own run and gets its own score and entry fee. In other classes it\'s one horse per rider.',
        ],
      },
      {
        id: 'cancel-registration',
        q: 'How do I cancel my registration?',
        a: [
          'Use Cancel my registration at the foot of the My Registration page. You can cancel yourself up to the cut-off its show management organization set — some allow it until the show starts, others close it some days before. After that, message the show office and they\'ll do it for you.',
          'Cancelling takes off your classes, stalls, futurity entries and side pot buy-ins. Any payment you\'ve already made stays on record for the office to refund.',
        ],
      },
      {
        id: 'paying',
        q: 'How do I pay? Can I pay through GaitDesk?',
        a: [
          'What I Owe on the show\'s page shows your itemized bill — class fees, stalls, shavings and the show\'s other charges.',
          'Where the show takes payments online, What I Owe has Pay online: pay your balance by card or from your bank account. The money goes straight to the show management organization; GaitDesk never holds it. A show may add a fee to a credit card payment, and the payment screen shows it before you pay; a debit card or bank payment has no fee. A bank payment takes a few days to settle, and What I Owe says it\'s on its way until then.',
          'Otherwise, pay the show office the way they ask.',
        ],
      },
      {
        id: 'early-rates',
        q: 'If I book at the early rate, will the price go up when the deadline passes?',
        a: [
          'No. An early rate is locked in on the day you book each item.',
        ],
      },
      {
        id: 'stalling-groups',
        q: 'Can I stall with friends and share a tack stall?',
        a: [
          'Where the show takes stalling groups, yes. In the Stalls section of your sign-up, choose Start a group, give it a name and pick who pays: each member books and pays for their own stalls, or the leader books and pays for everyone\'s. Then invite the others by email, whether or not they have a GaitDesk account. The link in the email adds them to the group; someone new makes an account first.',
          'The group\'s stalls and horses count together. A tack stall one of you books is covered by the horse stalls the rest of you book in the same stall period.',
          'Everyone in the group sees who is in it, their horses and their stalls, prices included. When the leader pays, the others can\'t book stalls of their own, and the stalls go on the leader\'s bill. Shavings, camping and permits are still each person\'s own.',
          'A show can set a last day to change groups. After that, message the show office.',
        ],
      },
      {
        id: 'waivers',
        q: 'Do I sign the entry blank and releases online?',
        a: [
          'Where a show posts them, yes: you read and sign them after you sign up, by typing your name. If you sign the paper copy instead, the show office records it at the desk.',
        ],
      },
      {
        id: 'my-shows',
        q: 'Where can I see everything I\'ve entered?',
        a: [
          'My Shows, in the top bar once you\'re signed in, lists every show you\'ve signed up for. Each opens the show\'s page with your own options on top: Add/Drop Classes, My Registration and What I Owe.',
          'On a show\'s Results page, My classes narrows the list to the classes you\'re entered in.',
        ],
      },
      {
        id: 'past-results',
        q: 'Where are my past results?',
        a: [
          'Under [My Account](/profile?tab=history), Show History lists your past shows, each with links to its results and schedule.',
        ],
      },
    ],
  },
  {
    id: 'trainers',
    title: 'Trainers',
    icon: '🤠',
    blurb: 'Your trainer profile, the horses you train, and showing yourself.',
    items: [
      {
        id: 'trainer-account',
        q: 'Do I need a trainer account?',
        a: [
          'A trainer account gives you a trainer profile — the record owners and show offices choose when they name you as a horse\'s trainer. You don\'t need one to show. You can [register as a trainer](/register/trainer) at any time.',
        ],
      },
      {
        id: 'horses-i-train',
        q: 'How do I see the horses I train?',
        a: [
          'The Horses tab under [My Account](/profile) lists every horse whose record names you as its trainer. Who trains a horse is its owner\'s call, so a horse appears there once its owner names you.',
        ],
      },
      {
        id: 'public-profile',
        q: 'What goes on my public profile?',
        a: [
          'It\'s public only while you\'re listed in the [Trainer Registry](/trainers). A Basic listing shows your name, business, town and the disciplines you train. On Pro it carries a Featured tag and also shows your bio, headshot, logo, photos, video links, rate sheet, website, social links, association cards and SafeSport, background-check and insurance badges.',
          'No email address or phone number is on it, on either plan, and nor is your zip code. Every listing has a Contact Trainer button instead: messages land in your GaitDesk inbox — the envelope in the top bar — and we email you a notice for each one.',
        ],
      },
      {
        id: 'trainer-registry',
        q: 'How do I advertise in the Trainer Registry?',
        a: [
          '[Register as a trainer](/register/trainer), and the next screen asks where you work, what you train and whether to make your listing public, then lets you pick Basic or Pro. If you already have an account, tick List in Trainer Registry under [My Account](/profile). Your listing needs your town, state, zip code and at least one discipline.',
          'Your listing has its own page you can share. Untick the box under My Account to take it down.',
        ],
      },
      {
        id: 'trainer-registry-pro',
        q: 'What do I get with Trainer Registry Pro, and how do I pay?',
        a: [
          'Basic is free. Pro puts you above Basic listings and nearest-first for exhibitors searching near you, with your distance shown, and adds photos, video links and your rate sheet. Both plans have a Contact Trainer button whose messages land in your GaitDesk inbox — the envelope in the top bar — with an email to tell you each one has arrived. [Compare the plans and their prices](/trainers/plans) — you don\'t need to sign in.',
          'GaitDesk doesn\'t take payment in the app. Choose Upgrade to Pro on your [Trainer Registry page](/profile/registry), and GaitDesk gets in touch to arrange it. Your listing switches to Pro once it\'s set up, and back to Basic if Pro runs out — nothing you added is lost.',
        ],
      },
      {
        id: 'safesport',
        q: 'Why does my profile ask for SafeSport and background-check dates?',
        a: [
          'So they\'re kept in one place with your record. GaitDesk records the dates you enter; it doesn\'t verify them with anyone.',
        ],
      },
      {
        id: 'trainer-memberships',
        q: 'Where do I add my association memberships?',
        a: [
          'Under My Account, in Affiliations — with your status (professional or non-pro) for each association.',
        ],
      },
      {
        id: 'trainer-also-shows',
        q: 'I train and I show. Can I enter classes too?',
        a: [
          'Yes. Follow a show\'s sign-up button. If your account isn\'t set up to enter shows yet, GaitDesk sends you to a page where you tick I also compete, then brings you back to the show.',
        ],
      },
      {
        id: 'entering-clients',
        q: 'Can I enter my clients in a show?',
        a: [
          'Not from your trainer account. Each exhibitor signs up from their own account, or the show office enters them at the registration desk.',
        ],
      },
    ],
  },
  {
    id: 'show-office',
    title: 'Show Managers & Secretaries',
    icon: '🗂️',
    blurb: 'Setting up and running a show from the office.',
    items: [
      {
        id: 'office-getting-started',
        q: 'How do we start running our shows on GaitDesk?',
        a: [
          '[Register as a Show Manager or a Show Secretary](/register/show-office) — one form, where you choose which you are. You can name your club or organization as you register: a new name sets up your organization, and a request to join one already on GaitDesk is approved by a GaitDesk administrator.',
          'Questions first? [Contact GaitDesk](/contact?topic=running_shows).',
        ],
      },
      {
        id: 'pricing',
        q: 'How much does GaitDesk cost for our shows?',
        a: [
          '[Contact GaitDesk](/contact?topic=pricing) and tell us a little about your shows — how many you run and roughly how many entries — and we\'ll get back to you.',
        ],
      },
      {
        id: 'manager-vs-secretary',
        q: 'What\'s the difference between a show manager and a show secretary?',
        a: [
          'A show manager creates shows, runs them and assigns their staff. A show secretary runs the office for the shows they work: classes, entries, back numbers, results and the registration desk. Both can manage their organization\'s staff list on the Staff tab of My Organizations.',
        ],
      },
      {
        id: 'show-company',
        q: 'What is a show management organization?',
        a: [
          'The club or business that runs your shows. Everyone in an organization can work its shows from the office, and paid features are switched on for a whole organization. Managers and secretaries can ask for colleagues to be added; a GaitDesk administrator approves each one.',
        ],
      },
      {
        id: 'show-setup',
        q: 'How do I set up a show?',
        a: [
          'Create the show and the setup wizard walks you through it, one step at a time: Basics & Staff, Judges, Lodging, Divisions, Events & Classes, Show Rules, Club Fees & Classes, Futurities & Side Pots, Fees, Scoring, Paperwork and Show Bill. Basics & Staff asks which breed associations and clubs the show is for: check as many as you need, and a new show starts with the ones your organization chose on My Organizations. Your organization\'s divisions, events and classes are there to start from, and every other class of your associations is there to add, or you can type your own. A step that doesn\'t apply to your show can be skipped.',
          'Nothing is shared between the associations at a show. Each division, event and class is one association\'s, or open: an open class belongs to no association and has no class code. If your show runs under two associations and both have a Trail, it has two, Trail (APHA) and Trail (AQHA).',
        ],
      },
      {
        id: 'publishing',
        q: 'When can exhibitors see and sign up for our show?',
        a: [
          'Once you publish it — a draft is hidden from the public. Publishing needs a venue, at least one class, and answers to two questions:',
          [
            'The last day exhibitors can sign up online. It can be any day up to the show\'s last, so they can still sign up while the show is running. Marking the show Completed closes sign-up.',
            'Until when exhibitors can enter and scratch their own classes — until each class starts, until a date you pick, or never (the show office makes every class change).',
          ],
        ],
      },
      {
        id: 'show-bill-import',
        q: 'Can GaitDesk set up a show from our printed show bill?',
        a: [
          'Yes, as a paid feature. Upload your show bill and GaitDesk reads it into a draft — details, judges, classes and fees — for you to check and correct. Nothing it reads is saved until you create the show.',
          'What the show bill says goes over your organization\'s usual settings, for that show only. Before you create the show, look down its classes to see which association each one belongs to, and change any that are wrong.',
          'If your organization doesn\'t have it yet, the Request upgrade button on your show list asks a GaitDesk administrator.',
        ],
      },
      {
        id: 'registration-desk',
        q: 'What is the registration desk?',
        a: [
          'One screen per exhibitor: their sign-up, classes, back number, paperwork check-in and balance. Anything the desk still needs to check is outlined in red and says what to do.',
        ],
      },
      {
        id: 'walk-ups',
        q: 'Can we enter somebody who doesn\'t have an account?',
        a: [
          'Yes. At the registration desk a walk-up needs only a first and last name. You can take their contact details, add their horses, enter their classes and record their payments without them ever creating an account.',
          'What you type in stays with that show. If they come to another of your shows, type them in again there.',
        ],
      },
      {
        id: 'find-exhibitor',
        q: 'Why can\'t we find or add an exhibitor who has an account?',
        a: [
          'They register for the show themselves. That puts them on its registration desk and lets your office see their details for that show. You can\'t add them, even if they registered for another of your shows.',
          'If the last day to sign up online has passed, you can move it to any day up to the show\'s last, even while the show is running. Then they can register.',
        ],
      },
      {
        id: 'two-records-one-person',
        q: 'The same exhibitor is on our desk twice. Can we merge them?',
        a: [
          'Only GaitDesk can merge exhibitor records, to protect exhibitors\' personal details. If one of the two has nothing on it, remove it from your show. Otherwise [contact us](/contact?topic=running_shows) with the show and both back numbers.',
        ],
      },
      {
        id: 'stalling-groups-office',
        q: 'How do stalling groups work for the show office?',
        a: [
          'Turn them on in Setup, Lodging, under Stalls & move-in: tick Exhibitors can form stalling groups. You can also set the last day exhibitors can change their groups.',
          'Each exhibitor\'s group shows at the registration desk, and you can change any group there at any time: add or take out members, change the leader or the stall order, change who pays, or break the group up. Stalls stay on whoever booked them.',
          'With GaitDesk Pro, the Stall Requests & Groups report under Financials lists each group in stall order, with every member\'s stalls, horses and stabling request.',
        ],
      },
      {
        id: 'paperwork-flags',
        q: 'Does GaitDesk stop an entry when paperwork is missing?',
        a: [
          'No. Missing or lapsed health papers, memberships and horse registrations are flagged for the desk to sort out, never used to refuse an entry.',
          'Your show chooses which papers it requires and which ones the desk inspects. Once staff sign a paper off, the horse is in good standing for that show.',
        ],
      },
      {
        id: 'number-horses',
        q: 'Can we give back numbers to horses instead of riders?',
        a: [
          'Yes. Each show numbers either its exhibitors or its horses. Exhibitors can ask for a number until the show starts; the desk can renumber anybody, and auto-assign fills in the rest.',
        ],
      },
      {
        id: 'posting-results',
        q: 'How do results get from the ring to the public?',
        a: [
          'Scribes enter placings or judges\' cards at the ring, and their screens save into a draft as they go. Nothing is public until the class is posted. After that, every change to the class\'s results is kept in its audit history.',
        ],
      },
      {
        id: 'payments-office',
        q: 'Does GaitDesk process payments?',
        a: [
          'GaitDesk builds each exhibitor\'s bill from your fees and records the payments your office collects. Financials shows what has been billed, collected and is still owing, and its reports print or export to CSV.',
          'With GaitDesk Pro, exhibitors can also pay their balance online, by card or bank, from What I Owe. Choose Set up Stripe payments on the Payment Settings tab of My Organizations. The money goes straight to your organization\'s own Stripe account, never through GaitDesk, and Stripe charges you its processing fee. You can pass a credit card fee on to exhibitors where surcharges are allowed: you set it there, as a percentage of the balance plus a dollar amount, and exhibitors see it before they pay. Payments made online show on each exhibitor\'s account alongside the ones you record.',
          'Setting up makes a new Stripe account just for your organization, and each organization you run gets its own. It doesn\'t connect a Stripe account you already have. If you already use Stripe, sign in with that login on Stripe\'s page and Stripe may offer to reuse your business and bank details; your existing account carries on as it is, with its own payouts and reports.',
          'Once Stripe is connected, Accept online payments on the same tab turns online payments on or off for all your shows. To take no cards at one show, choose that under Online payments on the Basics & Staff step of its setup.',
        ],
      },
      {
        id: 'company-show-settings',
        q: 'Can every new show start with our usual settings?',
        a: [
          'Yes. On the Show Settings tab of My Organizations, set what each new show starts with: the sign-up deadline and class-change window as days before the show, back numbers, which health papers you require, what the desk checks, your stalling rules and your standing notes for exhibitors. Step 1 of a new show fills these in for you, and you can change any of them for that show.',
          'They are copied when a show is created, so changing them later does not touch a show you have already set up. A show set up from its show bill keeps what the bill says. Each step of a show\'s setup highlights anything that is different from your organization\'s settings, with your own setting under it. Your cancellation cut-off and your Payment Settings are different: they apply to every show you run, straight away, though a show can turn online payments on or off for itself on its Fees step.',
        ],
      },
      {
        id: 'company-name',
        q: 'Can we change our organization\'s name?',
        a: [
          'Yes. On the Details tab of My Organizations, change the organization name and press Save details. Your shows and anybody asking to join your staff see the new name straight away; invoices GaitDesk has already sent keep the old one. It can\'t be a name another club or organization on GaitDesk already goes by, because people type it to ask to join.',
          'If the organization is just you, it follows the name on your profile until you rename it here. After that it keeps the name you gave it.',
        ],
      },
      {
        id: 'move-to-basic',
        q: 'Can we move from GaitDesk Pro to Basic?',
        a: [
          'Yes, while none of your shows is published or in progress. Pick Basic on the Subscription tab of My Organizations. A draft show that was set up on Pro can\'t be kept on Basic: moving deletes it, and you set it up again. GaitDesk names each one and asks before it deletes anything.',
          'Draft shows set up on Basic stay, and so do your finished shows, with their results and bills.',
          'If Pro ends on its own — a trial, a free upgrade, or a Pro+ year followed by Basic — a show set up on Pro that hasn\'t started is locked from the next day, published or not. Choose Pro or Pro+ to go on with it, or delete it if it is still a draft. A published one keeps its entries, but nobody can sign up or enter a class until you do. Exhibitors can still scratch or cancel. The Subscription tab lists those shows before Pro ends and after. A show that has already started keeps running.',
          'Moving up is different. You can choose Pro, or buy Pro+, at any time, even in the middle of a show or a free trial. Pro\'s features are on straight away, and Pro+ starts when its payment goes through.',
        ],
      },
      {
        id: 'several-organizations',
        q: 'Can I run more than one organization?',
        a: [
          'Yes. Show managers and show secretaries can both have several. On My Organizations, press + New organization and give it a name. Each organization has its own staff, show settings, payment settings, plan and invoices, and you switch between them at the top of the page. When more than one of them can set up shows, Step 1 of a new show asks which one it is for.',
          'To delete one, use Delete this organization at the bottom of its Details tab. It can\'t have any shows or anything left to pay GaitDesk. To close an organization that has run shows, message GaitDesk.',
        ],
      },
      {
        id: 'company-invite',
        q: 'How do we add somebody to our staff or crew?',
        a: [
          'On the Staff tab of My Organizations, open Staff and press Invite staff. Type their email address, choose their role — show manager, show secretary, scribe or gate steward — and press Send invite. Not sure which? Press Show Role Details for what each one does. GaitDesk emails them a link that works for 14 days. If they already have a GaitDesk account under that address, they sign in to accept it; if not, they make one from the link. Nobody joins until they open it, and only the account under that address can accept it. If the email doesn\'t arrive, press Send again.',
          'Somebody who already enters shows as an exhibitor keeps everything they have: accepting makes their account a show office or crew account, and they still sign up for other shows with their horses and entries as before.',
        ],
      },
      {
        id: 'company-staff-details',
        q: 'Where do we keep our staff\'s phone numbers?',
        a: [
          'On the Staff tab of My Organizations, open Staff and press anybody\'s name. Their card shows their email, the phone, address and emergency contact your office keeps for them, your notes, and the shows of yours they have worked, with anything coming up. Your office types these in; GaitDesk never shows you what somebody keeps on their own profile, because an organization can add people by email without asking them.',
        ],
      },
      {
        id: 'show-record',
        q: 'What can we send to the association after the show?',
        a: [
          'Show Record holds the results, class summary, entry cards, judges\' cards and compliance reports, and a printable bundle of the show\'s record to keep on file. Results reports include only posted classes.',
          'The judges\' signed paper cards remain the official record.',
        ],
      },
      {
        id: 'arena-screens',
        q: 'Can we put results on a TV at the arena?',
        a: [
          'Yes. Live Screens on the show\'s dashboard opens a full-screen Results Board, a Results & High Point board, and a Gate Board for a ring\'s in-gate. Sign in once on the TV\'s browser and leave it running.',
        ],
      },
      {
        id: 'high-point-circuits',
        q: 'Can we run high point and season circuits?',
        a: [
          'Yes. Give the show a points chart — build one from scratch, or start from one of your organization\'s templates on Points Systems — and the show\'s public Leaderboard keeps the standings. GaitDesk doesn\'t supply association charts: enter the points each place earns from the rules your show follows. A season circuit adds the standings up across several shows.',
        ],
      },
      {
        id: 'side-pots-futurities',
        q: 'Does GaitDesk handle side pots and futurities?',
        a: [
          'Yes. Side pots take buy-ins, show live standings and projected payouts, and are settled once their classes are done. Futurities have their own entry form — category prices, office fees and the futurity release — and Hi-Point standings. Nominations stay with the futurity itself; GaitDesk handles entering the show\'s futurity classes. Buy-ins and futurity charges go on the exhibitor\'s bill.',
        ],
      },
      {
        id: 'office-messages',
        q: 'Where do messages from exhibitors and the public go?',
        a: [
          'To the show\'s inbox — the envelope in the top bar. A message from somebody signed in and entered at the show carries their back number. You reply from your own email.',
        ],
      },
      {
        id: 'invite-staff',
        q: 'How do we add scribes and gate stewards?',
        a: [
          'Invite them from Basics & Staff, the first step of the show\'s setup. Each gets a link to set their own password and arrives already assigned to your show. Add a co-manager there too, so somebody else can run the show if you can\'t.',
        ],
      },
      {
        id: 'association-rules',
        q: 'Does GaitDesk enforce association rules?',
        a: [
          'Only the rules your organization turns on. Set them once in My Organizations, Show Rules — horses per rider and riders per horse, how many classes a horse goes in, classes that rule each other out, what an entry in each division needs (the rider\'s relationship to the owner, a signed statement), membership and registration checks, how many places are required and whether ties must be broken — and change them for any one show in its setup. Anything left off is managed outside GaitDesk.',
          'A horses-per-rider or riders-per-horse limit stops an online entry past it; the office can still enter one at the desk. Entry requirements and membership and registration checks flag an entry for your office rather than turning it away. None of it replaces the association\'s own rules or review.',
        ],
      },
      {
        id: 'desktop-layout',
        q: 'Can I work on a laptop?',
        a: [
          'Yes. Office accounts open on a desktop layout with a menu down the side. On a phone, the Mobile view button in the top bar switches layouts.',
        ],
      },
    ],
  },
  {
    id: 'ring-crew',
    title: 'Scribes, Gate Stewards & Judges',
    icon: '📋',
    blurb: 'Working the ring and the in-gate on show day.',
    items: [
      {
        id: 'crew-access',
        q: 'How do I get access to a show as a scribe or gate steward?',
        a: [
          'The show office invites you from the show\'s setup. Follow the link to set your password, and the show will already be on your list. If you sign in and your show isn\'t there, ask the show secretary to assign you.',
        ],
      },
      {
        id: 'scribe-saving',
        q: 'As a scribe, how do I save?',
        a: [
          'You don\'t need to: your screen saves as you go, and there is no Save button. Placings stay a draft until the class is posted, so nothing goes public half-entered.',
        ],
      },
      {
        id: 'judges-card',
        q: 'What does the judge\'s card do?',
        a: [
          'You mark each maneuver score and penalty the judge calls, and GaitDesk adds up the card. If a total looks wrong, the judge\'s call stands — tell the show office rather than changing a score. The office can override a total, and the override is recorded.',
        ],
      },
      {
        id: 'rider-missing',
        q: 'Why isn\'t a rider on my scribe screen?',
        a: [
          'Your screen lists the riders who went into the ring. A rider scratched or marked as a no-show at the gate is left off, unless they already have a placing.',
        ],
      },
      {
        id: 'ties',
        q: 'How are ties handled?',
        a: [
          'A tie is broken by ranking the tied entries, never by changing a score the judge called. A class with a tie left unbroken can still be posted with a shared place, once somebody confirms it.',
        ],
      },
      {
        id: 'gate-screen',
        q: 'What does the gate screen do?',
        a: [
          'It runs the in-gate for one show day: each class\'s order of go, checking riders in or marking them no-shows, and starting each class as it goes into the ring.',
        ],
      },
      {
        id: 'gate-check-in',
        q: 'When can I check riders in?',
        a: [
          'For any class that hasn\'t started, so you can work down the day as riders arrive. A class turns Ready on its own once every rider is checked in or marked a no-show.',
        ],
      },
      {
        id: 'no-show-vs-scratch',
        q: 'Is a no-show the same as a scratch?',
        a: [
          'No. A no-show stays entered and stays on the exhibitor\'s bill; it only records that they didn\'t ride. Scratching is the exhibitor\'s or the show office\'s decision, never the gate\'s.',
        ],
      },
      {
        id: 'class-order',
        q: 'Can I start classes out of order?',
        a: [
          'No. Only the next class in each ring can start, once it\'s ready, and starting it finishes the class ahead of it.',
          'For classes that run together, use Run with on the next class to start it alongside the one already in the ring. A class with nobody to ride it is skipped.',
        ],
      },
      {
        id: 'gate-undo',
        q: 'I {tapped} the wrong thing at the gate. Can I undo it?',
        a: [
          'Yes. Check-ins can be cleared, a start undone, and a finished class reopened — as long as a later class in that ring hasn\'t moved on past it.',
        ],
      },
      {
        id: 'gate-signal',
        q: 'What if I lose signal at the arena?',
        a: [
          'A {tap} that doesn\'t reach GaitDesk says so on screen, so you know to try again. While you\'re connected, the gate screen refreshes itself every 10 seconds.',
        ],
      },
      {
        id: 'judges',
        q: 'I\'m a judge. What does GaitDesk hold about me?',
        a: [
          'Your record in GaitDesk\'s judge registry: your name, contact details and association cards. Shows that hire you choose that record, so a correction made once reaches every show you work. If something on it is wrong, tell the show office that hired you.',
          'Every show office on GaitDesk can read the registry. The public sees only your name, on the shows you judge.',
        ],
      },
    ],
  },
  {
    id: 'account-help',
    title: 'Account & Troubleshooting',
    icon: '🔑',
    blurb: 'Passwords, email, privacy, and when something looks wrong.',
    items: [
      {
        id: 'forgot-password',
        q: 'I forgot my password.',
        a: [
          'Use [Forgot password](/forgot-password) and answer your security question. If you never set one, [contact GaitDesk](/contact?topic=account) and an administrator can reset your password for you.',
          'Set a security question under [My Account](/profile) so you can reset it yourself next time.',
        ],
      },
      {
        id: 'change-name',
        q: 'How do I change my name?',
        a: [
          'Under [My Account](/profile). Changing your name there also changes the name your entries and results are printed under.',
        ],
      },
      {
        id: 'no-email',
        q: 'I didn\'t get an email from GaitDesk.',
        a: [
          'Check your spam folder. Nothing in GaitDesk depends on an email arriving: anything that needs a link, such as approving a horse, also shows the link on screen for you to copy and send yourself.',
        ],
      },
      {
        id: 'out-of-date',
        q: 'The app looks out of date, or isn\'t showing a change.',
        a: [
          'GaitDesk keeps a copy on your device so it opens quickly. Refresh the page — or close the app and open it again — to load the latest version.',
        ],
      },
      {
        id: 'report-a-problem',
        q: 'Something isn\'t working. How do I report it?',
        a: [
          '[Tell us](/contact?topic=problem) what you were doing, which page you were on, and on what device. If the problem is with a particular show\'s entries or results rather than the app, message that show\'s office instead.',
        ],
      },
      {
        id: 'what-is-public',
        q: 'What information about me is public?',
        a: [
          'If you enter a show, its public schedule and results show your name and back number, and your horse with its owner, sire and dam.',
          'Your contact details, date of birth and bill are not shown publicly.',
        ],
      },
      {
        id: 'who-sees-my-details',
        q: 'When can a show see my contact details?',
        a: [
          'Only once you register for it. Until then, its office can\'t see your email, phone, address, date of birth, emergency contact, memberships or documents, and can\'t add your account to the show.',
          'Registering for one show doesn\'t open your details at the same organization\'s other shows. The full rule is in the [Terms](/terms).',
        ],
      },
    ],
  },
];

/** `{Tap}` and its other forms, as written in the FAQ's text. */
export const FAQ_TAP_WORD = new RegExp(`\\{(${TAP_WORDS.join('|')})\\}`, 'g');

/** The FAQ in the words of one layout: every `{Tap}` in a question or an answer
 *  becomes "Tap" on the mobile layout and "Click" on the desktop one. Links,
 *  ids and titles are left as written. */
export function faqForLayout(categories: FaqCategory[], layout: LayoutMode): FaqCategory[] {
  const words = (text: string) => text.replace(FAQ_TAP_WORD, (_, word: TapWord) => tapOrClick(layout, word));
  return categories.map((category) => ({
    ...category,
    items: category.items.map((item) => ({
      ...item,
      q: words(item.q),
      a: item.a.map((block) => (Array.isArray(block) ? block.map(words) : words(block))),
    })),
  }));
}

export interface FaqSegment {
  text: string;
  href?: string;
}

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

/** A block of answer text split into plain runs and links. */
export function faqSegments(text: string): FaqSegment[] {
  const segments: FaqSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const at = match.index ?? 0;
    if (at > last) segments.push({ text: text.slice(last, at) });
    segments.push({ text: match[1], href: match[2] });
    last = at + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

/** Answer text with the link markup taken out: for search and for the page's
 *  structured data, which carries text, not links. */
export function faqPlainText(blocks: FaqBlock[]): string {
  return blocks
    .flatMap((block) => (Array.isArray(block) ? block : [block]))
    .map((text) => text.replace(LINK, '$1'))
    .join(' ');
}

/**
 * The categories narrowed to the questions matching every word typed, in the
 * question or its answer, ignoring case. A category with nothing left is
 * dropped; an empty query returns everything.
 */
export function filterFaqs(categories: FaqCategory[], query: string): FaqCategory[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return categories;
  return categories
    .map((category) => ({
      ...category,
      items: category.items.filter((item) => {
        const haystack = `${item.q} ${faqPlainText(item.a)} ${category.title}`.toLowerCase();
        return words.every((word) => haystack.includes(word));
      }),
    }))
    .filter((category) => category.items.length > 0);
}
