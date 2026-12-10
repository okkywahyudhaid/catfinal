CREATE DATABASE IF NOT EXISTS spensatis_exam CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE spensatis_exam;

CREATE TABLE IF NOT EXISTS admins (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 username VARCHAR(80) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL,
 name VARCHAR(160) NOT NULL,
 active TINYINT(1) NOT NULL DEFAULT 1,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS students (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 username VARCHAR(100) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL,
 password_cipher TEXT NULL,
 name VARCHAR(180) NOT NULL,
 class_code VARCHAR(3) NOT NULL DEFAULT '',
 exam_number VARCHAR(40) NOT NULL DEFAULT '',
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 INDEX idx_students_class(class_code)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS questions (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 grade VARCHAR(1) NOT NULL,
 subject VARCHAR(120) NOT NULL,
 question_no INT NOT NULL,
 question_text MEDIUMTEXT NOT NULL,
 image_ref TEXT NULL,
 option_a TEXT NULL, option_b TEXT NULL, option_c TEXT NULL, option_d TEXT NULL, option_e TEXT NULL,
 answer_key VARCHAR(5) NOT NULL,
 question_type ENUM('PG','PGK') NOT NULL DEFAULT 'PG',
 alignment VARCHAR(10) NOT NULL DEFAULT 'justify',
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY uq_question(grade,subject,question_no),
 INDEX idx_question_bank(grade,subject,question_type)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS exam_rules (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 grade VARCHAR(1) NOT NULL,
 subject VARCHAR(120) NOT NULL,
 duration_minutes INT NULL,
 pg_count INT NULL,
 pgk_count INT NULL,
 UNIQUE KEY uq_rule(grade,subject)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS exam_sessions (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 username VARCHAR(100) NOT NULL,
 subject_key VARCHAR(180) NOT NULL,
 started_at DATETIME NOT NULL,
 question_order JSON NOT NULL,
 answers JSON NOT NULL,
 duration_minutes INT NOT NULL,
 updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY uq_session(username,subject_key),
 INDEX idx_session_started(started_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS exam_results (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 username VARCHAR(100) NOT NULL,
 subject_key VARCHAR(180) NOT NULL,
 submitted_at DATETIME NOT NULL,
 student_name VARCHAR(180) NOT NULL,
 answer_summary MEDIUMTEXT NULL,
 correct_count INT NOT NULL DEFAULT 0,
 score DECIMAL(5,2) NOT NULL DEFAULT 0,
 note VARCHAR(300) NULL,
 UNIQUE KEY uq_result(username,subject_key),
 INDEX idx_result_subject(subject_key)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_sessions (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 token CHAR(36) NOT NULL UNIQUE,
 username VARCHAR(100) NOT NULL,
 role ENUM('admin','student') NOT NULL,
 expires_at DATETIME NOT NULL,
 created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
 INDEX idx_user_session(username)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS exam_rooms (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 room_name VARCHAR(30) NOT NULL UNIQUE,
 left_classes JSON NOT NULL,
 right_classes JSON NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS room_seating (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 room_name VARCHAR(30) NOT NULL,
 desk_no INT NOT NULL,
 side ENUM('kiri','kanan') NOT NULL,
 username VARCHAR(100) NOT NULL,
 class_code VARCHAR(3) NOT NULL,
 INDEX idx_seating_room(room_name,desk_no)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS reset_logs (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 reset_at DATETIME NOT NULL,
 admin_username VARCHAR(80) NOT NULL,
 username VARCHAR(100) NOT NULL,
 student_name VARCHAR(180) NOT NULL,
 class_code VARCHAR(3) NOT NULL,
 subject_name VARCHAR(120) NOT NULL,
 status VARCHAR(30) NOT NULL,
 score DECIMAL(5,2) NULL,
 note VARCHAR(300) NULL,
 answer_summary MEDIUMTEXT NULL,
 INDEX idx_reset_time(reset_at)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS app_settings (
 k VARCHAR(60) NOT NULL PRIMARY KEY,
 v VARCHAR(255) NOT NULL
) ENGINE=InnoDB;