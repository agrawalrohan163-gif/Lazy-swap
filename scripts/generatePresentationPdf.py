from __future__ import annotations

from datetime import datetime
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, StyleSheet1, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import (
    HRFlowable,
    ListFlowable,
    ListItem,
    PageBreak,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


def build_styles() -> StyleSheet1:
    styles = getSampleStyleSheet()
    styles.add(
        ParagraphStyle(
            name="TitleMain",
            parent=styles["Title"],
            fontName="Helvetica-Bold",
            fontSize=28,
            leading=34,
            textColor=colors.HexColor("#0f172a"),
            spaceAfter=10,
        )
    )
    styles.add(
        ParagraphStyle(
            name="SubTitle",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=12,
            leading=16,
            textColor=colors.HexColor("#334155"),
            spaceAfter=18,
        )
    )
    styles.add(
        ParagraphStyle(
            name="H1Custom",
            parent=styles["Heading1"],
            fontName="Helvetica-Bold",
            fontSize=18,
            leading=22,
            textColor=colors.HexColor("#1e293b"),
            spaceBefore=8,
            spaceAfter=8,
        )
    )
    styles.add(
        ParagraphStyle(
            name="H2Custom",
            parent=styles["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=14,
            leading=18,
            textColor=colors.HexColor("#1e293b"),
            spaceBefore=6,
            spaceAfter=6,
        )
    )
    styles.add(
        ParagraphStyle(
            name="Body",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=10.5,
            leading=15,
            textColor=colors.HexColor("#0f172a"),
        )
    )
    styles.add(
        ParagraphStyle(
            name="SmallNote",
            parent=styles["Normal"],
            fontName="Helvetica-Oblique",
            fontSize=9,
            leading=12,
            textColor=colors.HexColor("#475569"),
        )
    )
    styles.add(
        ParagraphStyle(
            name="CodeCaption",
            parent=styles["Normal"],
            fontName="Helvetica-Bold",
            fontSize=10,
            leading=14,
            textColor=colors.HexColor("#1f2937"),
            spaceBefore=4,
            spaceAfter=2,
        )
    )
    return styles


def bullet_list(styles: StyleSheet1, items: list[str]) -> ListFlowable:
    return ListFlowable(
        [
            ListItem(Paragraph(item, styles["Body"]), leftIndent=8, value="bullet")
            for item in items
        ],
        bulletType="bullet",
        leftIndent=14,
        bulletFontName="Helvetica",
        bulletFontSize=8,
        bulletColor=colors.HexColor("#334155"),
        spaceAfter=6,
    )


def add_section_title(story: list, styles: StyleSheet1, text: str) -> None:
    story.append(Paragraph(text, styles["H1Custom"]))
    story.append(HRFlowable(width="100%", thickness=0.8, color=colors.HexColor("#cbd5e1")))
    story.append(Spacer(1, 8))


def build_pdf(output_path: Path) -> None:
    styles = build_styles()
    story: list = []

    # Cover
    story.append(Spacer(1, 1.2 * cm))
    story.append(Paragraph("SRDex", styles["TitleMain"]))
    story.append(Paragraph("Cross-Chain Token Swap Platform", styles["H1Custom"]))
    story.append(
        Paragraph(
            "Technical Presentation Dossier for Senior Review",
            styles["SubTitle"],
        )
    )
    story.append(
        Paragraph(
            "Prepared for architecture walkthrough, deployment review, and production readiness discussion.",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 0.6 * cm))
    story.append(
        Paragraph(
            f"Generated on: {datetime.now().strftime('%d %b %Y, %H:%M')}",
            styles["SmallNote"],
        )
    )
    story.append(Spacer(1, 1.2 * cm))
    story.append(
        Paragraph(
            "<b>One-line summary:</b> Production-grade cross-chain swap platform built on Ethereum Sepolia and Polygon Amoy.",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 0.6 * cm))
    story.append(
        bullet_list(
            styles,
            [
                "<b>8 phases complete:</b> contract, APIs, FSM, workers, frontend, status/history UX, security hardening, verification tooling.",
                "<b>Current baseline:</b> Hardhat tests passing, Jest tests passing, TypeScript strict-mode passing, production build passing.",
                "<b>Primary value:</b> deterministic state machine + secure webhook intake + safe refund fallback for failure paths.",
            ],
        )
    )
    story.append(PageBreak())

    # Executive summary
    add_section_title(story, styles, "1. Executive Summary")
    story.append(
        Paragraph(
            "SRDex is an end-to-end cross-chain swap system engineered with production-style safeguards rather than a demo-only flow. "
            "It combines on-chain escrow guarantees with off-chain orchestration to detect deposits, validate confirmations, execute routing, "
            "and recover funds through deterministic refund logic when needed.",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 6))
    story.append(
        Paragraph(
            "<b>Business-level objective:</b> allow a user to swap across chains with minimal manual intervention while preserving auditability and failure recovery.",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 8))
    story.append(
        bullet_list(
            styles,
            [
                "<b>User-facing:</b> swap widget, status tracking, history pages, wallet-gated UX where appropriate.",
                "<b>System-facing:</b> webhook-authenticated event ingestion, queue-based workers, Redis FSM state enforcement.",
                "<b>Risk-facing:</b> strict input validation, HMAC verification, rate limiting, refund retry policy, reorg detection.",
            ],
        )
    )

    add_section_title(story, styles, "2. Full Architecture")
    story.append(Paragraph("High-level data flow:", styles["Body"]))
    story.append(Spacer(1, 4))
    story.append(
        Preformatted(
            """User Wallet
   |
   v
SwapWidget (Next.js UI)
   |
   v
POST /api/swap/initiate
   |
   v
Redis FSM (PENDING)
   |
   v
User deposits to EscrowVault deposit address
   |
   v
Alchemy Webhook -> /api/webhook/alchemy (HMAC verified)
   |
   v
Redis FSM (DETECTED) + BullMQ confirmation job
   |
   v
Confirmation Worker (VALIDATING -> EXECUTING)
   |
   v
EscrowVault.execute + LI.FI route tracking
   |
   +--> COMPLETE (success)
   |
   +--> FAILED/EXPIRED -> refundQueue -> Refund Worker -> REFUNDED
""",
            style=styles["Code"],
        )
    )
    story.append(Spacer(1, 6))
    story.append(
        Paragraph(
            "<b>Design principle:</b> contract keeps custody, backend orchestrates state and transactions, and every critical transition is explicit and auditable.",
            styles["Body"],
        )
    )

    add_section_title(story, styles, "3. Phase-by-Phase Build Summary")
    phase_table_data = [
        ["Phase", "Scope", "Outcome"],
        ["1", "EscrowVault smart contract", "Secure deposit/execute/refund settlement on Sepolia + Amoy"],
        ["2", "Redis FSM + infra clients", "8-state lifecycle with atomic transition locking"],
        ["3", "Core API routes", "Initiate swap, webhook intake, status endpoint"],
        ["4", "Workers", "Confirmation pipeline, refund processor, TTL expiry scanner"],
        ["5", "Frontend widget", "Wallet UX, quote routing, swap initiation flow"],
        ["6", "Status + history UX", "Polling tracker, history API/page, tx hash linking"],
        ["7", "Security hardening", "18-item audit and remediations + security tests"],
        ["8", "Verification + docs", "Preflight and e2e smoke scripts + portfolio documentation"],
    ]
    phase_table = Table(phase_table_data, colWidths=[1.5 * cm, 5.0 * cm, 10.0 * cm])
    phase_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#0f172a")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ]
        )
    )
    story.append(phase_table)
    story.append(PageBreak())

    add_section_title(story, styles, "4. Swap Lifecycle and FSM")
    story.append(
        Paragraph(
            "FSM States: <b>PENDING, DETECTED, VALIDATING, EXECUTING, COMPLETE, FAILED, EXPIRED, REFUNDED</b>",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 4))
    story.append(
        Preformatted(
            """Valid transitions:
PENDING    -> DETECTED, EXPIRED
DETECTED   -> PENDING, DETECTED, VALIDATING
VALIDATING -> EXECUTING, FAILED
EXECUTING  -> COMPLETE, FAILED
FAILED     -> REFUNDED
EXPIRED    -> REFUNDED
COMPLETE   -> terminal
REFUNDED   -> terminal
""",
            style=styles["Code"],
        )
    )
    story.append(Spacer(1, 6))
    story.append(
        bullet_list(
            styles,
            [
                "Atomic lock (`SET NX EX`) prevents concurrent state mutation races.",
                "Transition lock is always released in `finally` block.",
                "TTL-based cleanup and expiry flow avoid stale pending swaps.",
            ],
        )
    )

    add_section_title(story, styles, "5. Smart Contract Overview (EscrowVault.sol)")
    story.append(
        bullet_list(
            styles,
            [
                "`depositNative` and `depositERC20` open swap positions with expiry.",
                "`execute` transfers net amount and fee split on successful route execution.",
                "`refund` returns funds to depositor when failed/expired paths occur.",
                "Security primitives: `ReentrancyGuard`, `SafeERC20`, owner-controlled execution.",
            ],
        )
    )
    story.append(Paragraph("Deployment targets:", styles["Body"]))
    story.append(
        bullet_list(
            styles,
            [
                "Ethereum Sepolia (chainId 11155111)",
                "Polygon Amoy (chainId 80002)",
            ],
        )
    )

    add_section_title(story, styles, "6. API Surface")
    api_table = Table(
        [
            ["Method", "Path", "Purpose"],
            ["POST", "/api/swap/initiate", "Validate + quote + create swap record"],
            ["POST", "/api/webhook/alchemy", "Verify HMAC, detect deposit, enqueue confirmation"],
            ["GET", "/api/swap/status/[swapId]", "Fetch current swap state + tx metadata"],
            ["GET", "/api/swap/history?address=0x...", "Wallet-specific historical swaps from Postgres"],
        ],
        colWidths=[2.0 * cm, 7.2 * cm, 7.3 * cm],
    )
    api_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story.append(api_table)
    story.append(PageBreak())

    add_section_title(story, styles, "7. Worker Pipeline")
    story.append(
        Paragraph(
            "The confirmation worker runs the heavy orchestration path. The refund worker and TTL worker provide reliability backstops.",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 6))
    story.append(
        bullet_list(
            styles,
            [
                "<b>confirmationWorker.ts</b>: confirmation counting, reorg detection, amount validation, route fetch, execute, bridge status polling, completion writeback.",
                "<b>refundWorker.ts</b>: executes `EscrowVault.refund()` with retry/backoff policy and dead-letter style manual intervention logging.",
                "<b>ttlExpiryWorker.ts</b>: scans pending swaps and marks expired swaps for refund queue processing.",
            ],
        )
    )
    story.append(Paragraph("Key reliability mechanisms:", styles["Body"]))
    story.append(
        bullet_list(
            styles,
            [
                "Reorg detection by block hash persistence and mismatch handling.",
                "All FAILED paths enqueue refund jobs.",
                "Exponential retry for refunds with operator escalation logs.",
            ],
        )
    )

    add_section_title(story, styles, "8. Security Posture (18-Point Checklist)")
    security_items = [
        "Webhook signature verification (HMAC SHA-256 + timing-safe compare) - PASS",
        "FSM transition lock discipline with SETNX/expiry/finally-release - PASS",
        "Deposit TTL and expiry enforcement - PASS",
        "Chain reorg detection and rollback path - PASS",
        "Min/max deposit server-side BigInt checks - PASS",
        "Destination address server-side validation - PASS",
        "FAILED -> refund job enqueue coverage - PASS",
        "Refund retry/backoff and manual intervention signal - PASS",
        "Relayer wallet model documented and enforced - PASS",
        "Rate limiting on public API endpoints - PASS",
        "UUID swap IDs - PASS",
        "Parameterized SQL usage - PASS",
        "Reentrancy guard on state-changing contract functions - PASS",
        "SafeERC20 usage for token movement - PASS",
        "No extra private keys in env - PASS",
        ".env.local excluded from git - PASS",
        "Webhook responds immediately after queueing - PASS",
        "Frontend polling cleanup on unmount - PASS",
    ]
    story.append(bullet_list(styles, security_items))

    add_section_title(story, styles, "9. Test and Quality Baseline")
    story.append(
        bullet_list(
            styles,
            [
                "Hardhat contract tests: 6 passing",
                "Jest unit/integration/security tests: 79 passing",
                "TypeScript strict build (`tsc --noEmit`): passing",
                "Next.js production build: passing (with required env vars)",
            ],
        )
    )
    story.append(PageBreak())

    add_section_title(story, styles, "10. Deployment on Vercel - What Goes Where")
    story.append(
        Paragraph(
            "SRDex is a hybrid deployment. The web app and API routes can run on Vercel, but the long-running BullMQ workers should run outside Vercel as a persistent process.",
            styles["Body"],
        )
    )
    story.append(Spacer(1, 6))
    deploy_table = Table(
        [
            ["Component", "Recommended Host", "Reason"],
            ["Next.js frontend + API routes", "Vercel", "Great fit for request/response serverless workloads"],
            ["BullMQ workers (`npm run workers`)", "Railway/Render/Fly.io/VM", "Needs always-on process and stable Redis consumers"],
            ["Redis (Upstash)", "Managed service", "Shared queue/state backend for API + workers"],
            ["Postgres (Neon)", "Managed service", "Persistent history and analytics storage"],
        ],
        colWidths=[5.0 * cm, 4.8 * cm, 6.7 * cm],
    )
    deploy_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ]
        )
    )
    story.append(deploy_table)
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "<b>Important:</b> if workers are not running, swaps can remain in DETECTED/VALIDATING and not reach COMPLETE/REFUNDED automatically.",
            styles["Body"],
        )
    )

    add_section_title(story, styles, "11. Step-by-Step Vercel Deployment Guide")
    story.append(Paragraph("A) Prepare repository and environment", styles["H2Custom"]))
    story.append(
        Preformatted(
            """# local
npm install
npm test
npx tsc --noEmit
""",
            style=styles["Code"],
        )
    )
    story.append(
        bullet_list(
            styles,
            [
                "Ensure `.env.example` is complete and accurate.",
                "Do not commit `.env.local`.",
                "Confirm contract addresses are correct for Sepolia/Amoy.",
            ],
        )
    )
    story.append(Paragraph("B) Import project to Vercel", styles["H2Custom"]))
    story.append(
        bullet_list(
            styles,
            [
                "Create a new Vercel project from your GitHub repository.",
                "Framework preset: Next.js (auto-detected).",
                "Root directory: repository root containing `package.json`.",
            ],
        )
    )
    story.append(Paragraph("C) Configure environment variables", styles["H2Custom"]))
    story.append(
        bullet_list(
            styles,
            [
                "Set all runtime variables for Production (and Preview if needed).",
                "Minimum required: Alchemy keys, webhook secret/id, Infura, LI.FI, Redis, Postgres, escrow addresses, relayer key.",
                "Use Vercel env targets (`production`, `preview`, `development`) appropriately.",
            ],
        )
    )
    story.append(Paragraph("D) Deploy", styles["H2Custom"]))
    story.append(
        Preformatted(
            """# CLI alternative
vercel deploy --prod
""",
            style=styles["Code"],
        )
    )
    story.append(
        bullet_list(
            styles,
            [
                "After deployment, note production URL (e.g. `https://your-app.vercel.app`).",
                "Update Alchemy webhook endpoint to `https://<domain>/api/webhook/alchemy`.",
            ],
        )
    )
    story.append(PageBreak())

    add_section_title(story, styles, "12. Worker Deployment (Non-Vercel)")
    story.append(
        Paragraph(
            "Deploy a separate worker service from the same repo (or a slim worker-only image) with command:",
            styles["Body"],
        )
    )
    story.append(
        Preformatted(
            """npm run workers""",
            style=styles["Code"],
        )
    )
    story.append(
        bullet_list(
            styles,
            [
                "Provide identical backend env vars used by API runtime (Redis, DB, RPC, relayer key, escrow addresses).",
                "Use restart policy and logs retention.",
                "Run at least 1 replica; 2+ for redundancy based on traffic.",
            ],
        )
    )

    add_section_title(story, styles, "13. Domain, SSL, and Production Readiness")
    story.append(
        Paragraph(
            "Custom domain setup (CLI flow example):",
            styles["Body"],
        )
    )
    story.append(
        Preformatted(
            """vercel domains add srdex.io <project-name>
vercel domains inspect srdex.io
# configure DNS records as instructed
""",
            style=styles["Code"],
        )
    )
    story.append(
        bullet_list(
            styles,
            [
                "Verify HTTPS certificate issuance after DNS propagation.",
                "Point webhook providers to the final domain once stable.",
                "Keep API rate limits enabled in all environments.",
            ],
        )
    )

    add_section_title(story, styles, "14. Demo Narrative for Senior Presentation")
    story.append(
        Paragraph(
            "Suggested 8-minute walkthrough script:",
            styles["Body"],
        )
    )
    story.append(
        bullet_list(
            styles,
            [
                "1) Introduce problem: secure cross-chain swap flow requires both on-chain and off-chain reliability.",
                "2) Show architecture: UI -> API -> FSM -> webhook -> workers -> contract -> LI.FI.",
                "3) Explain escrow model and why backend does not custody funds.",
                "4) Walk through FSM transitions and where failures are captured.",
                "5) Highlight security controls (signature verification, reorg checks, retries, refunds).",
                "6) Show test metrics and build status.",
                "7) Explain deployment split: Vercel for app/API, separate worker host for queues.",
                "8) Close with future roadmap (mainnet hardening, observability, analytics).",
            ],
        )
    )

    add_section_title(story, styles, "15. Operational Checklist (Day-1 / Day-2)")
    story.append(
        bullet_list(
            styles,
            [
                "Run `npx tsx scripts/preflight.ts` before each environment launch.",
                "Run `npx tsx scripts/e2eSmoke.ts` after every deployment.",
                "Keep relayer wallet funded on both chains (gas only, no user custody).",
                "Monitor queue backlog and failed-job counts.",
                "Monitor webhook 401 spikes (possible signature mismatch/abuse).",
                "Rotate secrets on schedule and after incidents.",
            ],
        )
    )

    add_section_title(story, styles, "16. Appendix - Environment Variables")
    env_rows = [
        ["Category", "Variables"],
        ["Frontend", "NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID, NEXT_PUBLIC_ALCHEMY_API_KEY"],
        ["Contracts", "NEXT_PUBLIC_ESCROW_VAULT_SEPOLIA, NEXT_PUBLIC_ESCROW_VAULT_AMOY"],
        ["RPC/Webhook", "ALCHEMY_API_KEY, ALCHEMY_WEBHOOK_SIGNING_KEY, ALCHEMY_WEBHOOK_ID_*"],
        ["Fallback RPC", "INFURA_API_KEY"],
        ["Routing", "LIFI_API_KEY, LIFI_INTEGRATOR"],
        ["Redis", "UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, REDIS_URL"],
        ["Database", "DATABASE_URL"],
        ["Relayer", "ESCROW_OWNER_KEY"],
        ["Policy", "PLATFORM_FEE_BPS, PLATFORM_FEE_RECIPIENT, MIN_DEPOSIT_WEI, MAX_DEPOSIT_WEI"],
    ]
    env_table = Table(env_rows, colWidths=[4.2 * cm, 12.3 * cm])
    env_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.8),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ]
        )
    )
    story.append(env_table)
    story.append(Spacer(1, 10))
    story.append(
        Paragraph(
            "End of dossier. SRDex is production-oriented and presentation-ready.",
            styles["SmallNote"],
        )
    )

    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=A4,
        leftMargin=1.6 * cm,
        rightMargin=1.6 * cm,
        topMargin=1.4 * cm,
        bottomMargin=1.4 * cm,
        title="SRDex Project Presentation",
        author="SRD",
        subject="Architecture, Security, Deployment and Operations",
    )
    doc.build(story)


def main() -> None:
    output = Path("SRDex_Project_Presentation.pdf")
    build_pdf(output)
    print(f"Generated: {output.resolve()}")


if __name__ == "__main__":
    main()

