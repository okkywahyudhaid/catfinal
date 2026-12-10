<?php
return [
  'db' => [
    'host' => getenv('DB_HOST') ?: '127.0.0.1',
    'port' => getenv('DB_PORT') ?: '3306',
    'name' => getenv('DB_NAME') ?: 'spensatis_exam',
    'user' => getenv('DB_USER') ?: 'root',
    'pass' => getenv('DB_PASS') ?: '',
    'charset' => 'utf8mb4',
  ],
  'app' => [
    'session_hours' => 2,
    'timezone' => 'Asia/Jakarta', 
    'app_key' => getenv('APP_KEY') ?: '',
    'default_duration' => 60,
    'default_pg' => 30,
    'default_pgk' => 5,
    'max_questions' => 500,
    'logo_drive_id' => '1hgr5zfum1HaBMm1uDEsx8sRfFVQ5PbSa',
    'allowed_origins' => ['*'], 
  ],
  'initial_admins' => [],
  'school' => [
    'grades' => ['7','8','9'],
    'rombel' => ['A','B','C','D','E','F','G','H'],
    'subjects' => ['PAIBP','Pendidikan Pancasila','Bahasa Indonesia','Matematika','IPA','IPS','Bahasa Inggris','Bahasa Jawa','PJOK','Informatika','Seni dan Prakarya'],
    'rows_per_room' => 4,
    'cols_per_room' => 4,
  ],
];