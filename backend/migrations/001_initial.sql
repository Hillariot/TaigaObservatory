create table app_users (
    id uuid primary key default gen_random_uuid(),
    username text not null unique,
    password_hash text not null,
    role text not null check (role in ('admin','observer')),
    enabled boolean not null default true,
    security_stamp uuid not null default gen_random_uuid()
);

create table stations (
    id text primary key,
    name text not null,
    location text not null default '',
    demo boolean not null default false,
    key_hash text not null,
    poll_url text,
    poll_seconds integer not null check (poll_seconds between 5 and 86400),
    stale_seconds integer not null check (stale_seconds between 10 and 604800),
    retention_days integer not null check (retention_days between 1 and 3650),
    heat_capacity double precision not null default 4186 check (heat_capacity > 0),
    density double precision not null default 0.997 check (density > 0),
    last_seen timestamptz,
    last_poll timestamptz
);

create table sensors (
    station_id text not null references stations(id) on delete cascade,
    id text not null,
    name text not null,
    location text not null default '',
    zone text not null default '',
    metric text not null,
    unit text not null,
    role text,
    minimum double precision,
    maximum double precision,
    enabled boolean not null default true,
    primary key (station_id,id),
    check (minimum is null or maximum is null or minimum <= maximum)
);
create unique index sensors_role on sensors(station_id,role) where role is not null and enabled;

create table readings (
    station_id text not null,
    sensor_id text not null,
    at timestamptz not null,
    metric text not null,
    unit text not null,
    value double precision,
    valid boolean not null,
    quality text not null check (quality in ('ok','error','missing','range')),
    primary key (station_id,sensor_id,at),
    foreign key (station_id,sensor_id) references sensors(station_id,id),
    check (not valid or value is not null)
);
create index readings_station_time on readings(station_id, at desc);

create table equipment (
    station_id text not null references stations(id) on delete cascade,
    id text not null,
    name text not null,
    kind text not null,
    sensor_id text,
    primary key (station_id,id),
    foreign key (station_id,sensor_id) references sensors(station_id,id)
);

create table cameras (
    id uuid primary key default gen_random_uuid(),
    station_id text not null references stations(id) on delete cascade,
    name text not null,
    protocol text not null check (protocol in ('http','mjpeg','rtsp')),
    source_url text not null,
    gateway_url text
);
create index cameras_station on cameras(station_id);

create table observations (
    id uuid primary key default gen_random_uuid(),
    station_id text not null references stations(id) on delete cascade,
    category text not null,
    title text not null,
    notes text not null,
    at timestamptz not null,
    author text not null
);
create index observations_station_time on observations(station_id,at desc);
create table photos (
    id uuid primary key default gen_random_uuid(),
    observation_id uuid not null references observations(id) on delete cascade,
    media_type text not null,
    content bytea not null
);
create index photos_observation on photos(observation_id);

create table technical_log (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    station_id text references stations(id) on delete set null,
    level text not null,
    event text not null,
    detail text not null
);
create index technical_log_time on technical_log(at desc);
