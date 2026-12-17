-- Synthetic, isolated test database only. Never use as a production migration.
CREATE TABLE users (
    id uuid PRIMARY KEY, email text NOT NULL UNIQUE, username text NOT NULL,
    password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE teachers (
    id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id),
    name text NOT NULL, email text, subjects jsonb,
    years_at_school numeric, teaching_hours numeric
);
CREATE TABLE exam_weeks (
    id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id),
    week_data jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
