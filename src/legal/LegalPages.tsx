import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Wordmark } from '@/components/brand/Wordmark'
import { BRAND } from '@/lib/brand'
import { LEGAL } from './legalInfo'

/*
 * DRAFT legal pages, written in plain language from what the app actually stores (see the
 * Supabase migrations and marketing/pricing.md for the services it uses). They are a starting
 * point for the owner and a lawyer, not legal advice. Business details live in legalInfo.ts.
 *
 * Keep Hudl out of both pages. Stored play clips (supabase/migrations/20261222174314_play_clip_videos.sql)
 * are described plainly on the privacy page, because they can show players.
 */

const focusRing = 'rounded-sm focus-visible:focus-ring'

/** A business detail that has not been filled in yet, highlighted so it can't be missed. */
function Fill({ value, label }: { value: string | null; label: string }) {
  if (value != null && value.trim() !== '') return <>{value}</>
  return (
    <span
      data-placeholder={label}
      className="rounded border border-dashed border-primary/60 bg-primary/10 px-1 font-medium text-primary"
    >
      [{label}]
    </span>
  )
}

const Company = () => <Fill value={LEGAL.company} label="legal business name" />
function Email() {
  if (LEGAL.email == null || LEGAL.email.trim() === '') {
    return <Fill value={null} label="contact email" />
  }
  return (
    <a href={`mailto:${LEGAL.email}`} className="text-foreground underline">
      {LEGAL.email}
    </a>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-display text-2xl font-extrabold tracking-tight uppercase">{title}</h2>
      <div className="mt-3 grid gap-3 text-pretty text-muted-foreground [&_li]:ml-5 [&_li]:list-disc [&_strong]:text-foreground [&_ul]:grid [&_ul]:gap-1.5">
        {children}
      </div>
    </section>
  )
}

function LegalLayout({
  title,
  other,
  children,
}: {
  title: string
  other: { to: string; label: string }
  children: ReactNode
}) {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-4 py-4 sm:px-6">
        {/* A full load, not a router link: only a fresh visit to / shows the landing page. */}
        <a href="/" aria-label={`${BRAND.name} home`} className={focusRing}>
          <Wordmark />
        </a>
        <Link
          to={other.to}
          className={`text-sm font-medium text-muted-foreground hover:text-foreground ${focusRing}`}
        >
          {other.label}
        </Link>
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-6 pb-20 sm:px-6">
        {LEGAL.draft ? (
          <p
            role="note"
            data-testid="legal-draft"
            className="mb-8 rounded-lg border border-primary/40 bg-primary/10 p-4 text-sm"
          >
            <strong>Draft.</strong> This page is still being reviewed and may change before{' '}
            {BRAND.name} launches paid plans.
          </p>
        ) : null}
        <h1 className="font-display text-4xl font-extrabold tracking-tight uppercase sm:text-5xl">
          {title}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated {LEGAL.updated}</p>
        {children}
      </main>
    </div>
  )
}

export function TermsPage() {
  return (
    <LegalLayout title="Terms of Service" other={{ to: '/privacy', label: 'Privacy Policy' }}>
      <div className="mt-6 grid gap-3 text-pretty text-muted-foreground">
        <p>
          These terms are the agreement between you and <Company /> (&quot;we&quot;,
          &quot;us&quot;), which runs {BRAND.name} at {BRAND.url.replace('https://', '')}. By
          creating an account, accepting an invite, or buying a plan or course, you agree to them.
          Our <Link to="/privacy">Privacy Policy</Link> explains what we do with your information.
        </p>
      </div>

      <Section title="Accounts">
        <ul>
          <li>
            You need to be at least 18 to create an account through sign-up. Sign-up is for coaches
            and other adults who run a team.
          </li>
          <li>
            Players join only through an invite from their coach. A player under 18 uses{' '}
            {BRAND.name} with the consent of a parent, guardian or their school, which the coach
            confirms before sending the invite.
          </li>
          <li>
            Keep your password to yourself. You are responsible for what happens under your account,
            so tell us right away if you think someone else has used it.
          </li>
          <li>Give us a real name and an email address you can receive mail at.</li>
        </ul>
      </Section>

      <Section title="If you run a team">
        <p>Head coaches and the coaches they add agree that they:</p>
        <ul>
          <li>Have permission from their school or program to use {BRAND.name} with the team.</li>
          <li>
            Get consent from a parent, guardian or the school before inviting a player, and only
            invite players they coach.
          </li>
          <li>
            Add only the player details the team actually needs, such as names, jersey numbers and
            positions, and follow their school&apos;s rules about student information.
          </li>
          <li>Remove people from the team when they should no longer have access.</li>
        </ul>
      </Section>

      <Section title="Plans and payment">
        <ul>
          <li>
            <strong>Starter</strong> is free, with the limits shown on our plans page.
          </li>
          <li>
            <strong>Team and Program plans</strong> are billed once a year and renew automatically
            each year until you cancel. Only the head coach can buy, change or cancel a plan.
          </li>
          <li>
            You can cancel any time from the Billing page. The plan stays active until the end of
            the year you paid for and then does not renew. If a renewal payment fails and stays
            unpaid for more than 14 days, the team moves to Starter.
          </li>
          <li>
            <strong>Courses</strong> are one-time purchases. A course you buy stays unlocked on your
            account for good, on any team or none, as long as your account is open and in good
            standing.
          </li>
          <li>
            Prices are the ones shown at checkout, in US dollars. If we change the price of a plan,
            we will tell the head coach before the next renewal, and the new price applies from that
            renewal.
          </li>
          <li>
            Payments are handled by Stripe on its own secure pages. We never see or store your full
            card number. Schools can ask to pay by invoice against a purchase order.
          </li>
          <li>
            <strong>Refunds:</strong> <Fill value={LEGAL.refunds} label="refund policy" />
          </li>
        </ul>
      </Section>

      <Section title="Your content">
        <p>
          The plays, playbooks, play sheets, depth charts, play clips and other material your team
          adds are yours. Only upload game video that you have the right to use. You give us
          permission to store, copy and show that material to the people on your team, only so we
          can run {BRAND.name} for you. We don&apos;t claim ownership of it and we don&apos;t use it
          to sell ads.
        </p>
        <p>
          If your team moves to a smaller plan, what you already made stays readable. If you delete
          your account or team, we delete your content as our{' '}
          <Link to="/privacy">Privacy Policy</Link> describes.
        </p>
      </Section>

      <Section title="Our content">
        <p>
          {BRAND.name}, its software, 3D views, design and course lessons belong to us. You may use
          course lessons for your own learning and to coach your own team. Please don&apos;t copy,
          resell or republish them, or share your account so others can get them.
        </p>
      </Section>

      <Section title="Fair use">
        <p>When you use {BRAND.name}, please don&apos;t:</p>
        <ul>
          <li>Break the law, or harass, threaten or bully anyone, including players.</li>
          <li>Add information about people that you have no right to share.</li>
          <li>
            Try to get into accounts, teams or data that aren&apos;t yours, or test, probe or
            overload our systems.
          </li>
          <li>Copy the service with bots or scrapers, or resell access to it.</li>
        </ul>
        <p>
          If someone breaks these terms, we may suspend or close their account. Where we can, we
          will tell them first and give them a chance to fix the problem.
        </p>
      </Section>

      <Section title="Ending your account">
        <p>
          You can stop using {BRAND.name} at any time. To close your account, email us at <Email />.
          A head coach who closes an account should first pass the team to another coach or cancel
          the team&apos;s plan.
        </p>
      </Section>

      <Section title="Coaching decisions are yours">
        <p>
          {BRAND.name} helps teams learn and plan. It does not replace a coach&apos;s judgment about
          what is safe for players. Football is a contact sport, and decisions about practice, play
          calls and player safety stay with the coaching staff and the school.
        </p>
      </Section>

      <Section title="No guarantees">
        <p>
          We work hard to keep {BRAND.name} running and accurate, but we provide it &quot;as
          is&quot;. We can&apos;t promise it will always be available, free of errors, or that it
          will help your team win. To the extent the law allows, we disclaim warranties that are not
          written in these terms.
        </p>
      </Section>

      <Section title="Limits on liability">
        <p>
          To the extent the law allows, we are not responsible for indirect or unexpected losses,
          such as lost profits or lost data, and our total responsibility for any claim about{' '}
          {BRAND.name} is limited to what you paid us in the 12 months before the claim.
        </p>
      </Section>

      <Section title="Changes">
        <p>
          We may update these terms as {BRAND.name} grows. If a change matters, we will tell you by
          email or in the app before it takes effect. Using {BRAND.name} after that means you accept
          the new terms.
        </p>
      </Section>

      <Section title="Governing law">
        <p>
          These terms are governed by the laws of the State of{' '}
          <Fill value={LEGAL.governingState} label="state" />, United States, without regard to its
          conflict of laws rules.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          Questions about these terms? Email <Email />.
        </p>
      </Section>
    </LegalLayout>
  )
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy" other={{ to: '/terms', label: 'Terms of Service' }}>
      <div className="mt-6 grid gap-3 text-pretty text-muted-foreground">
        <p>
          {BRAND.name} is run by <Company /> (&quot;we&quot;, &quot;us&quot;). This policy explains
          what we collect, why, who can see it, and the choices you have. The short version: we
          collect what a team needs to install and learn its plays, we show it only to that team,
          and we never sell it or use it for ads.
        </p>
      </div>

      <Section title="What we collect">
        <ul>
          <li>
            <strong>Your account:</strong> your name, email address and password. Passwords are
            stored scrambled (hashed), so we can&apos;t read them.
          </li>
          <li>
            <strong>Your team:</strong> the team name, school, season, and each member&apos;s role
            (head coach, coach or player) and position.
          </li>
          <li>
            <strong>Roster details coaches add:</strong> a player&apos;s name, jersey number,
            graduation year, height, weight, depth chart spot and any notes the coach writes.
          </li>
          <li>
            <strong>Team material:</strong> plays you draw or chart, playbooks, play sheets and
            players&apos; answers on them, homework, scout packs and depth charts.
          </li>
          <li>
            <strong>Play clips:</strong> when a coach cuts a game into plays, the short clip of each
            play they keep is uploaded and saved with the team, along with the game details they
            enter, like the opponent, team names and jersey colors. The full game video stays on the
            coach&apos;s computer and is never uploaded. Clips can show players and anyone else on
            the field.
          </li>
          <li>
            <strong>Learning activity:</strong> which plays a player opens, which views they use,
            how long they spend, reps they start and finish, homework progress, course lessons they
            finish and scores on read drills. Coaches use this to see who has learned the install.
          </li>
          <li>
            <strong>Consent records:</strong> when a coach invites a player, we save that the coach
            confirmed consent from a parent, guardian or the school, and when they did.
          </li>
          <li>
            <strong>Purchases:</strong> your plan, its status and renewal date, and the courses you
            bought. Stripe collects your card details on its own pages; we keep only the Stripe
            customer and subscription IDs that link your account to them.
          </li>
          <li>
            <strong>Site visits:</strong> Vercel Web Analytics counts page views without cookies,
            from details like the page, the referring site, the country and the type of device and
            browser. Our hosting and database providers also keep short-lived technical logs, which
            include IP addresses, to run and secure the service.
          </li>
          <li>
            <strong>The Daily Read game:</strong> the public game at /daily saves your picks and
            score for the day with a random ID kept in your browser. It doesn&apos;t ask for your
            name or account, and only daily totals are ever shown.
          </li>
        </ul>
      </Section>

      <Section title="What stays in your browser">
        <p>
          Your browser keeps your sign-in session, a note of when you were last active (so we can
          sign you out after a long break), and plays you draw before saving them to your team. We
          don&apos;t use advertising or tracking cookies.
        </p>
      </Section>

      <Section title="How we use it">
        <ul>
          <li>To run {BRAND.name}: sign you in, show your team its plays and track progress.</li>
          <li>
            To send the emails the service needs, like invites, sign-up confirmation and password
            resets.
          </li>
          <li>To take payments and manage plans.</li>
          <li>To keep the service secure, fix problems and learn which features help teams.</li>
        </ul>
        <p>
          We don&apos;t sell personal information, we don&apos;t show ads, and we don&apos;t build
          marketing profiles of players.
        </p>
      </Section>

      <Section title="Who can see it">
        <ul>
          <li>
            Coaches on a team see that team&apos;s roster, material, play clips and each
            player&apos;s activity.
          </li>
          <li>
            Players see their own team&apos;s plays and the homework assigned to them, but not its
            stored play clips. No one outside a team can find it or see inside it.
          </li>
          <li>
            We share information only with the companies that help us run {BRAND.name}, and only
            what each one needs: <strong>Supabase</strong> (database and sign-in),{' '}
            <strong>Vercel</strong> (website hosting and visit counts), <strong>Resend</strong>{' '}
            (email), <strong>Stripe</strong> (payments) and <strong>GitHub</strong> (encrypted
            nightly database backups).
          </li>
          <li>
            We may also share information if the law requires it, to protect someone&apos;s safety,
            or as part of a sale or merger of the business, in which case this policy keeps applying
            to it.
          </li>
        </ul>
      </Section>

      <Section title="Players and children">
        <p>
          Many players are high school students, and some may be younger. We take extra care with
          their information:
        </p>
        <ul>
          <li>
            Players can&apos;t sign themselves up. They join only through an invite from their
            coach, and the coach must first confirm that a parent, guardian or the school has
            consented.
          </li>
          <li>
            For players under 13, we rely on that consent from a parent or from the school acting
            for parents, and we collect only what the team needs to use {BRAND.name}.
          </li>
          <li>
            When a school uses {BRAND.name}, we use player information only to provide the service
            to that school&apos;s team, and never for anything else.
          </li>
          <li>
            A parent or guardian can ask to see their child&apos;s information, have it corrected or
            deleted, or stop any further collection. Ask the coach, or email us at <Email />.
          </li>
        </ul>
      </Section>

      <Section title="How long we keep it">
        <p>
          We keep your information while your account or team is active. When a coach deletes a
          player&apos;s data from the team, or you ask us to delete your account, we delete that
          information from the live service. Copies in our encrypted backups are erased within about
          30 days. Stored play clips stay with the team until a coach asks us to remove them or the
          team is deleted. Records of purchases may be kept longer where tax or accounting law
          requires.
        </p>
      </Section>

      <Section title="How we protect it">
        <p>
          Information travels over encrypted connections. Our database uses access rules so each
          team can reach only its own data, and only a team&apos;s coaches can see its roster and
          play clips. Clips are watched through links that stop working after an hour. No system is
          perfectly secure, so if we learn of a breach that affects you, we will tell you.
        </p>
      </Section>

      <Section title="Your choices">
        <ul>
          <li>Coaches can edit or remove roster details at any time.</li>
          <li>
            Anyone can ask us for a copy of their information, or to correct or delete it, by
            emailing <Email />. We&apos;ll answer within 30 days.
          </li>
          <li>
            Depending on where you live, you may have more rights under your state&apos;s law. We
            honor those requests too.
          </li>
        </ul>
      </Section>

      <Section title="Changes">
        <p>
          If we change this policy in a way that matters, we&apos;ll tell you by email or in the app
          before the change takes effect, and update the date at the top.
        </p>
      </Section>

      <Section title="Contact">
        <p>
          Questions or requests about privacy? Email <Email />.
        </p>
      </Section>
    </LegalLayout>
  )
}
