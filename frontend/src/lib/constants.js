import {
  BookOpen,
  CalendarClock,
  ClipboardList,
  Dumbbell,
  File,
  FileImage,
  FileText,
  FileType,
  Flame,
  GraduationCap,
  HeartPulse,
  Library,
  Link2,
  NotebookPen,
  PartyPopper,
  RefreshCw,
  Target,
} from 'lucide-react';

/** Colour choices for subjects - warm, editorial and readable on cream surfaces. */
export const SUBJECT_PALETTE = [
  { value: '#D9552B', name: 'Ember' },
  { value: '#E0A458', name: 'Amber' },
  { value: '#3D6B4F', name: 'Sage' },
  { value: '#2F6690', name: 'Steel' },
  { value: '#7A5AA6', name: 'Plum' },
  { value: '#B4465E', name: 'Rose' },
  { value: '#8C6A3F', name: 'Cocoa' },
  { value: '#4F6D7A', name: 'Slate' },
];

export const DEFAULT_SUBJECT_COLOR = '#D9552B';

export const SESSION_TYPES = [
  { value: 'reading', label: 'Reading', icon: BookOpen },
  { value: 'practice', label: 'Practice', icon: Dumbbell },
  { value: 'revision', label: 'Revision', icon: RefreshCw },
  { value: 'lecture', label: 'Lecture', icon: GraduationCap },
  { value: 'assignment', label: 'Assignment', icon: ClipboardList },
];

export const SESSION_TYPE_MAP = Object.fromEntries(SESSION_TYPES.map((item) => [item.value, item]));

export const FOCUS_PRESETS = [15, 25, 45, 60];

export const FOCUS_RATINGS = [
  { value: 1, label: 'Scattered' },
  { value: 2, label: 'Distracted' },
  { value: 3, label: 'Steady' },
  { value: 4, label: 'Focused' },
  { value: 5, label: 'Deep flow' },
];

export const PRIORITIES = [
  { value: 'high', label: 'High', hint: 'Do it first' },
  { value: 'medium', label: 'Medium', hint: 'This week' },
  { value: 'low', label: 'Low', hint: 'When there is room' },
];

export const PRIORITY_MAP = Object.fromEntries(PRIORITIES.map((item) => [item.value, item]));

export const TASK_COLUMNS = [
  { id: 'todo', label: 'To do', hint: 'Ready when you are', tone: 'todo' },
  { id: 'in_progress', label: 'In progress', hint: 'One thing at a time', tone: 'progress' },
  { id: 'done', label: 'Done', hint: 'Proof of progress', tone: 'done' },
];

export const EXAM_TYPES = [
  { value: 'final', label: 'Final' },
  { value: 'midterm', label: 'Midterm' },
  { value: 'quiz', label: 'Quiz' },
  { value: 'assignment', label: 'Assignment' },
  { value: 'other', label: 'Other' },
];

export const EXAM_TYPE_MAP = Object.fromEntries(EXAM_TYPES.map((item) => [item.value, item]));

export const NOTE_KINDS = {
  text: { label: 'Text note', icon: NotebookPen, tone: 'paper' },
  link: { label: 'Saved link', icon: Link2, tone: 'steel' },
  pdf: { label: 'PDF', icon: FileText, tone: 'ember' },
  image: { label: 'Image', icon: FileImage, tone: 'sage' },
  doc: { label: 'Document', icon: FileType, tone: 'steel' },
  file: { label: 'File', icon: File, tone: 'paper' },
};

export const REC_CATEGORIES = {
  focus: { label: 'Focus', icon: Flame },
  plan: { label: 'Plan', icon: Target },
  recovery: { label: 'Recovery', icon: HeartPulse },
  library: { label: 'Library', icon: Library },
  celebrate: { label: 'Win', icon: PartyPopper },
};

export const REC_PRIORITY_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

export const EXAM_RADAR_ICON = CalendarClock;

/** Prompt starters shown in the coach empty state. */
export const COACH_PROMPTS = [
  'What should I study today?',
  'How is my week going?',
  'Any exams or deadlines coming up?',
  "I feel stuck - help me start.",
];

export const DAILY_GOAL_OPTIONS = [30, 45, 60, 90, 120, 150, 180];

export const DAILY_GOAL_RANGE = { min: 15, max: 720 };

export const MAX_TAGS_PER_ITEM = 8;
export const MAX_TAG_LENGTH = 24;
export const MAX_NOTE_TITLE = 140;
export const MAX_PAPER_TITLE = 160;
export const MAX_TASK_TITLE = 160;
export const MAX_MESSAGE_LENGTH = 2000;

export const PAGE_META = {
  '/': { eyebrow: 'Overview', title: 'Dashboard' },
  '/focus': { eyebrow: 'Focus room', title: 'Focus' },
  '/subjects': { eyebrow: 'Your courses', title: 'Subjects' },
  '/tasks': { eyebrow: 'Task board', title: 'Tasks' },
  '/library': { eyebrow: 'Notes & papers', title: 'Library' },
  '/coach': { eyebrow: 'Study coach', title: 'Coach' },
};
