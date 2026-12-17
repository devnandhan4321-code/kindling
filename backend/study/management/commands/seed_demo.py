import random
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management.base import BaseCommand
from django.db import transaction
from django.utils import timezone
from django.utils.text import slugify

from accounts.models import User
from coach.engine import fallback_chat_reply
from coach.models import ChatMessage, Conversation
from library.models import Note, QuestionPaper, Tag
from study.models import StudySession, Subject, Task
from study.services import build_study_snapshot

DEMO_USERNAME = "demo"
DEMO_PASSWORD = "KindleDemo2026!"
DEMO_EMAIL = "maya@kindling.app"


def make_pdf(title: str, lines: list[str]) -> bytes:
    """Create a tiny valid one-page PDF using only the standard library (ASCII text)."""
    def esc(text: str) -> str:
        return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    stream_lines = ["BT", "/F1 20 Tf", "50 780 Td", f"({esc(title)}) Tj", "/F1 11 Tf", "0 -34 Td"]
    for line in lines:
        stream_lines.append(f"({esc(line)}) Tj")
        stream_lines.append("0 -18 Td")
    stream_lines.append("ET")
    stream = "\n".join(stream_lines).encode("latin-1", "replace")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for number, body in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf += f"{number} 0 obj\n".encode("ascii") + body + b"\nendobj\n"
    xref_at = len(pdf)
    pdf += f"xref\n0 {len(objects) + 1}\n".encode("ascii")
    pdf += b"0000000000 65535 f \n"
    for offset in offsets[1:]:
        pdf += f"{offset:010d} 00000 n \n".encode("ascii")
    pdf += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_at}\n%%EOF\n"
    ).encode("ascii")
    return bytes(pdf)


def tag_for(user, name: str) -> Tag:
    """Get or create one normalized tag for a user."""
    slug = slugify(name)[:40]
    tag, _ = Tag.objects.get_or_create(user=user, slug=slug, defaults={"name": name})
    return tag


class Command(BaseCommand):
    help = "Seed the Kindling demo account with study history, library files and a sample chat."

    def add_arguments(self, parser):
        parser.add_argument(
            "--fresh",
            action="store_true",
            help="Delete and recreate the demo account (only the demo account is touched).",
        )

    @transaction.atomic
    def handle(self, *args, **options):
        if options["fresh"]:
            User.objects.filter(username=DEMO_USERNAME).delete()

        if User.objects.filter(username=DEMO_USERNAME).exists():
            self.stdout.write(
                self.style.WARNING(
                    "Demo account already exists. Run `python manage.py seed_demo --fresh` to rebuild it."
                )
            )
            return

        today = timezone.localdate()
        now = timezone.now()
        rng = random.Random(42)

        user = User.objects.create_user(
            username=DEMO_USERNAME,
            email=DEMO_EMAIL,
            password=DEMO_PASSWORD,
            display_name="Maya",
            daily_goal_minutes=90,
        )
        self.stdout.write(f"Created demo user: {DEMO_USERNAME}")

        # --- Subjects ---------------------------------------------------------------------
        dsa = Subject.objects.create(
            user=user,
            name="Data Structures & Algorithms",
            color="#D9552B",
            description="Graphs, dynamic programming, complexity and timed problem sets.",
            target_minutes_per_week=240,
            exam_date=today + timedelta(days=9),
        )
        dbms = Subject.objects.create(
            user=user,
            name="Database Systems",
            color="#2F6690",
            description="Relational design, SQL, transactions, indexing and normalisation.",
            target_minutes_per_week=180,
            exam_date=today + timedelta(days=16),
        )
        react = Subject.objects.create(
            user=user,
            name="React Foundations",
            color="#3D6B4F",
            description="Components, state, effects and building calm interfaces with plain CSS.",
            target_minutes_per_week=150,
        )
        maths = Subject.objects.create(
            user=user,
            name="Discrete Mathematics",
            color="#7A5AA6",
            description="Logic, proofs, combinatorics and recurrence relations.",
            target_minutes_per_week=120,
            exam_date=today + timedelta(days=26),
        )

        # --- Six weeks of focus sessions --------------------------------------------------
        practice_notes = {
            dsa: [
                "BFS layer-by-layer; wrote out the queue invariant before coding.",
                "Recurrence practice: T(n) = 2T(n/2) + n. Master theorem feels automatic now.",
                "Redid the sliding window problem that caught me in the last quiz.",
            ],
            dbms: [
                "Normalised the library schema to 3NF and checked every functional dependency.",
                "Read about covering indexes, then tested EXPLAIN on the practice queries.",
                "Two-phase locking vs MVCC - wrote a short comparison from memory.",
            ],
            react: [
                "Rebuilt a filter panel without derived state. Much easier to reason about.",
                "Read the useEffect docs and listed the three cases where an effect is unnecessary.",
                "Split a large card into small components and checked keyboard focus.",
            ],
            maths: [
                "Worked through inclusion-exclusion examples until the signs stopped tripping me up.",
                "Solved four recurrence questions by repeated substitution.",
                "Proof by induction: wrote the base case, hypothesis and step explicitly.",
            ],
        }
        session_types = ["reading", "practice", "practice", "revision", "lecture"]

        def add_session(subject, days_ago, minutes, session_type=None, focus=4):
            day = today - timedelta(days=days_ago)
            StudySession.objects.create(
                user=user,
                subject=subject,
                duration_minutes=minutes,
                studied_on=day,
                focus_rating=focus,
                session_type=session_type or rng.choice(session_types),
                notes=rng.choice(practice_notes[subject]),
            )

        # Older six weeks: realistic gaps and varied lengths.
        weighted_subjects = [dsa, dsa, dsa, dbms, dbms, dbms, react, react, maths, maths]
        for days_ago in range(41, 8, -1):
            if rng.random() > 0.72:
                continue
            subject = rng.choice(weighted_subjects)
            for _ in range(rng.choice([1, 1, 2])):
                add_session(
                    subject,
                    days_ago,
                    rng.choice([25, 30, 35, 40, 45, 50, 60]),
                    focus=rng.choice([3, 4, 4, 5]),
                )

        # The last eight days are active, so the demo has a meaningful streak to show.
        week_pattern = [
            (dsa, 40), (dbms, 30), (react, 25),
            (dsa, 45), (maths, 25), (dbms, 35),
            (dsa, 30), (react, 25), (maths, 30),
            (dsa, 50), (dbms, 30), (react, 20),
            (dbms, 40), (dsa, 35), (react, 25),
            (dsa, 45), (maths, 30), (dbms, 30),
            (dsa, 30), (react, 25), (dbms, 30),
        ]
        pattern_index = 0
        for days_ago in range(7, 0, -1):
            for _ in range(3):
                subject, minutes = week_pattern[pattern_index % len(week_pattern)]
                pattern_index += 1
                add_session(subject, days_ago, minutes, "practice", 4)

        # Today: 110 focused minutes against a 90-minute goal - goal met, with exam work included.
        add_session(dsa, 0, 50, "practice", 5)
        add_session(dbms, 0, 35, "revision", 4)
        add_session(react, 0, 25, "reading", 4)

        # --- Task board -------------------------------------------------------------------
        open_tasks = [
            ("Finish graph traversal problem set", dsa, "high", "todo", today - timedelta(days=2), 60,
             "BFS/DFS mixed set. Start with the shortest-path variant from the notes."),
            ("Normalise ER diagram for library DB", dbms, "high", "in_progress", today - timedelta(days=1), 45,
             "Check partial dependencies before drawing the final 3NF diagram."),
            ("Review React useEffect notes", react, "medium", "todo", today, 25,
             "Re-read the saved note and list one effect that could be removed."),
            ("Attempt 2024 DBMS end-sem paper", dbms, "high", "todo", today + timedelta(days=3), 90,
             "Closed book for 60 minutes, then mark every answer honestly."),
            ("Build mock dashboard layout", react, "medium", "in_progress", today + timedelta(days=4), 60,
             "Use CSS grid and a small data object. No new dependencies."),
            ("Solve 10 recurrence questions", maths, "medium", "todo", today + timedelta(days=6), 45,
             "Focus on characteristic equations and repeated substitution."),
            ("Revise DSA mock test mistakes", dsa, "medium", "todo", today + timedelta(days=8), 40,
             "Group mistakes by pattern: graph modelling, off-by-one, complexity."),
            ("Read Chapter 5: Transactions", dbms, "low", "todo", today + timedelta(days=10), 35,
             "Make one-page notes on ACID and isolation levels."),
            ("Tidy component folder structure", react, "low", "todo", None, 20,
             "One component per file; keep layout and UI primitives separate."),
        ]
        for title, subject, priority, status, due, minutes, description in open_tasks:
            Task.objects.create(
                user=user, subject=subject, title=title, description=description, priority=priority,
                status=status, due_date=due, estimated_minutes=minutes,
            )

        completed_tasks = [
            ("Set up the React project", react, 0),
            ("Finish SQL joins worksheet", dbms, 1),
            ("Write Big-O cheat sheet", dsa, 2),
            ("Prove first induction theorem", maths, 4),
            ("Build a reusable Modal component", react, 6),
            ("Redo graph representation quiz", dsa, 9),
            ("Summarise normal forms", dbms, 12),
            ("Draft a weekly study routine", dsa, 16),
        ]
        for index, (title, subject, days_ago) in enumerate(completed_tasks):
            completed_at = now - timedelta(days=days_ago, hours=index)
            Task.objects.create(
                user=user,
                subject=subject,
                title=title,
                description="Completed during a focus block.",
                priority="medium",
                status=Task.Status.DONE,
                due_date=(completed_at - timedelta(days=1)).date(),
                estimated_minutes=30,
                completed_at=completed_at,
            )

        # --- Notes (text, link and uploaded files) ---------------------------------------
        def add_tags(instance, names):
            for name in names:
                instance.tags.add(tag_for(user, name))

        big_o = Note.objects.create(
            user=user,
            subject=dsa,
            title="Big-O cheat sheet",
            content=(
                "## Patterns worth recognising\n"
                "- **Two pointers** on sorted arrays: O(n) time, O(1) space.\n"
                "- **Sliding window** for longest/shortest contiguous ranges: O(n).\n"
                "- **Binary search on the answer** when the predicate is monotonic: O(n log n) or better.\n\n"
                "### Traps\n"
                "1. Count the work inside nested loops, not the number of loops.\n"
                "2. Recursive calls add stack space - include it in the analysis.\n"
                "3. Always state what `n` measures."
            ),
            is_pinned=True,
        )
        add_tags(big_o, ["revision", "complexity"])

        graphs = Note.objects.create(
            user=user,
            subject=dsa,
            title="Graph algorithms - BFS and DFS walkthrough",
            content="Printed walkthrough with the dry-run tables from Thursday's practice session.",
            file=SimpleUploadedFile(
                "Graph algorithms - BFS and DFS walkthrough.pdf",
                make_pdf(
                    "Graph Algorithms: BFS and DFS Walkthrough",
                    [
                        "BFS: queue + visited set; explores in layers and finds shortest paths in unweighted graphs.",
                        "DFS: stack or recursion; useful for connected components, cycles and topological order.",
                        "Dry run: starting from node A, BFS visits A, B, C, then D, E before F.",
                        "Common mistake: marking a node visited when popping instead of when enqueueing.",
                        "Practice: trace both traversals on the 7-node graph from the DSA problem sheet.",
                    ],
                ),
                content_type="application/pdf",
            ),
        )
        add_tags(graphs, ["graphs", "revision"])

        acid = Note.objects.create(
            user=user,
            subject=dbms,
            title="ACID properties in one page",
            content=(
                "**Atomicity** - all or nothing. A transaction is a single logical unit.\n\n"
                "**Consistency** - the database moves from one valid state to another.\n\n"
                "**Isolation** - concurrent transactions do not corrupt each other's view; "
                "isolation levels trade strictness for concurrency.\n\n"
                "**Durability** - once committed, it survives a crash (write-ahead logging)."
            ),
        )
        add_tags(acid, ["transactions", "revision"])

        effects = Note.objects.create(
            user=user,
            subject=react,
            title="useEffect lifecycle notes",
            content="When an effect is unnecessary, and how cleanup prevents stale subscriptions.",
            file=SimpleUploadedFile(
                "useEffect lifecycle notes.pdf",
                make_pdf(
                    "useEffect Lifecycle Notes",
                    [
                        "You might not need an effect: derive values during render when possible.",
                        "An effect synchronises a component with something outside React.",
                        "Cleanup runs before the next effect and when the component unmounts.",
                        "Always list reactive values in the dependency array.",
                        "For data fetching, handle loading, error and an ignore flag to avoid stale updates.",
                    ],
                ),
                content_type="application/pdf",
            ),
        )
        add_tags(effects, ["hooks", "react"])

        docs_link = Note.objects.create(
            user=user,
            subject=react,
            title="React docs - You Might Not Need an Effect",
            source_url="https://react.dev/learn/you-might-not-need-an-effect",
            content="Reference for removing unnecessary effects and simplifying derived state.",
        )
        add_tags(docs_link, ["hooks", "docs"])

        css_note = Note.objects.create(
            user=user,
            subject=react,
            title="Plain CSS layout recipes",
            content=(
                "- **Masonry-ish cards:** `repeat(auto-fill, minmax(260px, 1fr))`.\n"
                "- **Sticky sidebar:** grid with `align-items: start`.\n"
                "- **Fluid type:** `clamp()` for display headings.\n\n"
                "Keep tokens in one file and component styles near the layout that uses them."
            ),
        )
        add_tags(css_note, ["css", "layout"])

        # --- Question paper repository -----------------------------------------------------
        def add_paper(title, subject, exam_type, year, description, tags, downloads, lines):
            paper = QuestionPaper.objects.create(
                user=user,
                subject=subject,
                title=title,
                exam_type=exam_type,
                exam_year=year,
                description=description,
                download_count=downloads,
                file=SimpleUploadedFile(
                    f"{slugify(title)}.pdf", make_pdf(title, lines), content_type="application/pdf"
                ),
            )
            add_tags(paper, tags)
            return paper

        add_paper(
            "DSA End Semester Paper 2024",
            dsa,
            QuestionPaper.ExamType.FINAL,
            2024,
            "Previous end-semester paper. Good coverage of graphs, greedy choices and dynamic programming.",
            ["graphs", "dp"],
            7,
            [
                "Section A - Short answers: asymptotic notation, recurrence relations and hashing.",
                "Section B - Graphs: BFS/DFS applications and shortest paths on unweighted graphs.",
                "Section C - Dynamic programming: 0/1 knapsack and longest common subsequence.",
                "Section D - Design a solution and justify the time and space complexity.",
                "Time: 3 hours. Maximum marks: 100. Closed book.",
            ],
        )
        add_paper(
            "Database Systems Mid Semester Paper 2025",
            dbms,
            QuestionPaper.ExamType.MIDTERM,
            2025,
            "Covers ER modelling, normal forms, relational algebra and SQL query writing.",
            ["sql", "normalization"],
            4,
            [
                "Q1. Draw an ER diagram for a university library and map it to a relational schema.",
                "Q2. Prove that the given relation is in 2NF but not in 3NF; decompose it.",
                "Q3. Write SQL queries for top borrowers and overdue loans.",
                "Q4. Explain joins and write relational algebra expressions.",
                "Time: 90 minutes. Maximum marks: 50.",
            ],
        )
        add_paper(
            "React Lab Assessment 2025",
            react,
            QuestionPaper.ExamType.OTHER,
            2025,
            "Lab-style tasks on component design, lists, forms and effects.",
            ["hooks", "state"],
            2,
            [
                "Task 1. Build a filterable list with an empty state and accessible controls.",
                "Task 2. Extract a form into a controlled component with inline validation.",
                "Task 3. Explain one effect in your app and when its cleanup runs.",
                "Task 4. Refactor repeated markup into a reusable component.",
                "Time: 2 hours. Maximum marks: 40.",
            ],
        )

        # --- A sample, truthful chat thread ------------------------------------------------
        snapshot = build_study_snapshot(user)
        prompt = "I have two overdue tasks and an exam soon. What should I focus on today?"
        reply = fallback_chat_reply(snapshot, prompt)
        conversation = Conversation.objects.create(user=user, title="Plan today around my deadlines")
        ChatMessage.objects.create(conversation=conversation, role=ChatMessage.Role.USER, content=prompt)
        ChatMessage.objects.create(
            conversation=conversation,
            role=ChatMessage.Role.ASSISTANT,
            content=reply,
            metadata={"source": "rules", "provider": "Local coach", "model": None},
        )

        paper_count = QuestionPaper.objects.filter(user=user).count()
        self.stdout.write(self.style.SUCCESS("\nKindling demo is ready."))
        self.stdout.write(f"  Username: {DEMO_USERNAME}")
        self.stdout.write(f"  Password: {DEMO_PASSWORD}")
        self.stdout.write(f"  Email:    {DEMO_EMAIL}")
        self.stdout.write(
            f"  Data: {Subject.objects.filter(user=user).count()} subjects, "
            f"{StudySession.objects.filter(user=user).count()} sessions, "
            f"{Note.objects.filter(user=user).count()} notes, {paper_count} papers, "
            f"{Task.objects.filter(user=user).count()} tasks"
        )
        self.stdout.write(f"  Snapshot XP: {snapshot['xp']} · Level {snapshot['level']} ({snapshot['level_title']})")
