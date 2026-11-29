// ChemQuest configuration. Values here are safe to publish:
// the Firebase web config is public by design, and access is enforced by Firestore security rules.

export const APP_NAME = 'ChemQuest';

export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAtXBwvhO-0rwvlVi54AaiDqvtRT_-m9DE',
  authDomain: 'ib-chem-flashcards.firebaseapp.com',
  projectId: 'ib-chem-flashcards',
  storageBucket: 'ib-chem-flashcards.firebasestorage.app',
  messagingSenderId: '315607686776',
  appId: '1:315607686776:web:e30da69aae6196e29bd78d',
};
export const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/12.19.0';

export const STUDENT_UID = 'SFs6fkNZU9XURWxiPsOM5qUoVNg2';
export const PARENT_UID = 'mf17edJSUmcmrlwFsZ2ZpaSsgKZ2';

// Approximate start of the May 2027 IB exam session. Update once the timetable is confirmed.
export const EXAM_DATE = '2027-05-01';

export const DAILY_GOAL = 10;          // answers per day that keep the streak alive
export const NEW_PER_DAY_DEFAULT = 10; // new cards introduced per day
export const SESSION_SIZE = 20;        // cards per round
// Leitner: days until next review after reaching box b (box 0 = new/missed, review tomorrow).
// Matches the schedule in "Memory Techniques for Chemistry": next session, 3 days, 1 week, 2-3 weeks, monthly.
export const INTERVALS = [1, 3, 7, 16, 35];
export const MAX_BOX = 4;

export const BOSS = { questions: 10, hp: 80, hearts: 3, seconds: 90, dmg: 10, crit: 15, critWithin: 20 };

export const WORLDS = [
  { id: 'S1', name: 'Structure 1', title: 'Particulate nature of matter', color: '#4f8cff',
    boss: { name: 'The Quantum Phantom', emoji: '👻' },
    topics: [['S1.1', 'Particulate nature of matter'], ['S1.2', 'The nuclear atom'], ['S1.3', 'Electron configurations'], ['S1.4', 'The mole'], ['S1.5', 'Ideal gases']] },
  { id: 'S2', name: 'Structure 2', title: 'Bonding and structure', color: '#22c3e6',
    boss: { name: 'The Lattice Golem', emoji: '🗿' },
    topics: [['S2.1', 'The ionic model'], ['S2.2', 'The covalent model'], ['S2.3', 'The metallic model'], ['S2.4', 'From models to materials']] },
  { id: 'S3', name: 'Structure 3', title: 'Classification of matter', color: '#34d399',
    boss: { name: 'The Hydra-Carbon', emoji: '🐉' },
    topics: [['S3.1', 'The periodic table'], ['S3.2', 'Functional groups']] },
  { id: 'R1', name: 'Reactivity 1', title: 'What drives chemical reactions?', color: '#fb923c',
    boss: { name: 'The Enthalpy Inferno', emoji: '🔥' },
    topics: [['R1.1', 'Measuring enthalpy changes'], ['R1.2', 'Energy cycles in reactions'], ['R1.3', 'Energy from fuels']] },
  { id: 'R2', name: 'Reactivity 2', title: 'How much, how fast, how far?', color: '#f472b6',
    boss: { name: 'The Equilibrium Sphinx', emoji: '🦁' },
    topics: [['R2.1', 'The amount of chemical change'], ['R2.2', 'The rate of chemical change'], ['R2.3', 'The extent of chemical change']] },
  { id: 'R3', name: 'Reactivity 3', title: 'Mechanisms of chemical change', color: '#a78bfa',
    boss: { name: 'The Redox Kraken', emoji: '🐙' },
    topics: [['R3.1', 'Proton transfer reactions'], ['R3.2', 'Electron transfer reactions'], ['R3.3', 'Electron sharing reactions'], ['R3.4', 'Electron-pair sharing reactions']] },
];
