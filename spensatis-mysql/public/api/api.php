<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *'); // Batasi ke domain frontend saat produksi
header('Vary: Origin');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

$root = dirname(__DIR__, 2);
$cfg = require $root.'/config/config.php';
$local = $root.'/config/config.local.php';
if (is_file($local)) $cfg = array_replace_recursive($cfg, require $local);

// Samakan zona waktu PHP dan MySQL agar hitungan sisa waktu ujian tidak bergeser.
date_default_timezone_set($cfg['app']['timezone'] ?? 'Asia/Jakarta');

function db(): PDO {
  global $cfg; static $pdo = null;
  if ($pdo) return $pdo;
  $d=$cfg['db'];
  $pdo=new PDO("mysql:host={$d['host']};port={$d['port']};dbname={$d['name']};charset={$d['charset']}",$d['user'],$d['pass'],[
    PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES=>false,
    PDO::MYSQL_ATTR_INIT_COMMAND=>"SET time_zone = '".date('P')."'"
  ]);
  return $pdo;
}
function out($v): never { echo json_encode($v,JSON_UNESCAPED_UNICODE|JSON_INVALID_UTF8_SUBSTITUTE); exit; }
function setting(string $k,string $def=''): string {
  static $c=null;
  if($c===null){$c=[];try{db()->exec('CREATE TABLE IF NOT EXISTS app_settings(k VARCHAR(60) NOT NULL PRIMARY KEY, v VARCHAR(255) NOT NULL) ENGINE=InnoDB');foreach(rows('SELECT k,v FROM app_settings') as $r)$c[$r['k']]=$r['v'];}catch(Throwable $e){}}
  return $c[$k]??$def;
}
function showScore(): bool { return setting('show_score','1')!=='0'; }
function hideScores($v){ if(!is_array($v))return $v;foreach($v as $k=>$x)$v[$k]=($k==='skor'||$k==='benar')?null:hideScores($x);return $v; }
function fail(string $m,int $code=400): never { http_response_code($code); out(['error'=>$m]); }
function rows(string $sql,array $p=[]): array { $s=db()->prepare($sql);$s->execute($p);return $s->fetchAll(); }
function one(string $sql,array $p=[]): ?array { $s=db()->prepare($sql);$s->execute($p);$r=$s->fetch();return $r?:null; }
function runq(string $sql,array $p=[]): int { $s=db()->prepare($sql);$s->execute($p);return $s->rowCount(); }
function school(): array { global $cfg;return $cfg['school']; }
function subjects(): array { $o=[];foreach(school()['grades'] as $g)$o[$g]=school()['subjects'];return $o; }
function classCodes(): array { $o=[];foreach(school()['grades'] as $g)$o[$g]=array_map(fn($r)=>$g.$r,school()['rombel']);return $o; }
function gradeOf(string $c): string { $c=strtoupper(trim($c));return preg_match('/^[789][A-H]?$/',$c)?$c[0]:''; }
function fullClass(string $c): string { $c=strtoupper(trim($c));return preg_match('/^[789][A-H]$/',$c)?$c:''; }
function subjectKey(string $g,string $s): string { return "Kelas {$g} - {$s}"; }
function parseKey(string $k): array { if(preg_match('/^Kelas ([789]) - (.+)$/',$k,$m))return ['grade'=>$m[1],'subject'=>$m[2]];return ['grade'=>'','subject'=>$k]; }
function validSubject(string $g,string $s): bool { return in_array($s,subjects()[$g]??[],true); }
function fetchRemote(string $url): array {
  if(function_exists('curl_init')){$ch=curl_init($url);curl_setopt_array($ch,[CURLOPT_RETURNTRANSFER=>true,CURLOPT_FOLLOWLOCATION=>true,CURLOPT_TIMEOUT=>15]);$body=curl_exec($ch);$type=curl_getinfo($ch,CURLINFO_CONTENT_TYPE)?:'application/octet-stream';curl_close($ch);return [$body===false?'':$body,$type];}
  $body=@file_get_contents($url,false,stream_context_create(['http'=>['timeout'=>15,'follow_location'=>1]]));return [$body===false?'':$body,'image/jpeg'];
}
function initAdmins(): void {
  global $cfg;
  foreach(($cfg['initial_admins']??[]) as $a){
    if(!one('SELECT id FROM admins WHERE username=?',[$a['username']])) runq('INSERT INTO admins(username,password_hash,name) VALUES(?,?,?)',[$a['username'],password_hash($a['password'],PASSWORD_DEFAULT),$a['name']]);
  }
}
function auth(string $token,bool $admin=false): array {
  if(!$token) fail('Sesi berakhir. Silakan login kembali.',401);
  $s=one('SELECT * FROM user_sessions WHERE token=? AND expires_at>NOW()',[$token]);
  if(!$s) fail('Sesi berakhir atau akun dipakai login di perangkat lain. Silakan login kembali.',401);
  if($admin && $s['role']!=='admin') fail('Akses ditolak. Hanya admin.',403);
  $active=one('SELECT token FROM user_sessions WHERE username=? AND expires_at>NOW() ORDER BY id DESC LIMIT 1',[$s['username']]);
  if(!$active || $active['token']!==$token) fail('Akun sudah login di perangkat lain. Silakan login kembali.',401);
  return $s;
}
function student(string $u): ?array { return one('SELECT * FROM students WHERE username=?',[$u]); }
function passwordEncrypt(string $plain): string {
  global $cfg; $key=(string)($cfg['app']['app_key']??''); if(strlen($key)<32) fail('APP_KEY belum diatur pada config.local.php.');
  $iv=random_bytes(12);$tag='';$cipher=openssl_encrypt($plain,'aes-256-gcm',hash('sha256',$key,true),OPENSSL_RAW_DATA,$iv,$tag);
  return base64_encode($iv.$tag.$cipher);
}
function passwordDecrypt(?string $value): string {
  global $cfg; if(!$value||strlen((string)($cfg['app']['app_key']??''))<32)return '';
  $raw=base64_decode($value,true);if($raw===false||strlen($raw)<29)return '';$iv=substr($raw,0,12);$tag=substr($raw,12,16);$cipher=substr($raw,28);
  return openssl_decrypt($cipher,'aes-256-gcm',hash('sha256',$cfg['app']['app_key'],true),OPENSSL_RAW_DATA,$iv,$tag)?:'';
}
function rulesFor(string $g,string $m): array {
  global $cfg;
  $base=one("SELECT * FROM exam_rules WHERE grade='*' AND subject='*'")??[];
  $specific=one('SELECT * FROM exam_rules WHERE grade=? AND subject=?',[$g,$m])??[];
  return ['durasi'=>max(1,(int)($specific['duration_minutes']??$base['duration_minutes']??$cfg['app']['default_duration'])),
    'pg'=>max(0,(int)($specific['pg_count']??$base['pg_count']??$cfg['app']['default_pg'])),
    'pgk'=>max(0,(int)($specific['pgk_count']??$base['pgk_count']??$cfg['app']['default_pgk']))];
}
function qbank(string $g,string $m): array { return rows('SELECT * FROM questions WHERE grade=? AND subject=? ORDER BY question_no LIMIT 500',[$g,$m]); }
function typeQ(array $q): string { return strtoupper((string)$q['question_type'])==='PGK'?'PGK':'PG'; }
function cleanLetters($v): string { $s=preg_replace('/[^A-D]/','',strtoupper((string)$v));$a=array_unique(str_split($s));sort($a);return implode('',$a); }
function qSelect(string $g,string $m,bool $random=true): array {
  $r=qbank($g,$m);$pg=[];$pgk=[];foreach($r as $q){if(typeQ($q)==='PGK')$pgk[]=$q;else $pg[]=$q;}
  if($random){shuffle($pg);shuffle($pgk);} $a=rulesFor($g,$m);return array_merge(array_slice($pg,0,$a['pg']),array_slice($pgk,0,$a['pgk']));
}
function sessionRow(string $u,string $key): ?array { return one('SELECT * FROM exam_sessions WHERE username=? AND subject_key=?',[$u,$key]); }
function resultRow(string $u,string $key): ?array { return one('SELECT * FROM exam_results WHERE username=? AND subject_key=?',[$u,$key]); }
function remaining(array $s): int { return (int)round(((int)$s['duration_minutes']*60)-(time()-strtotime($s['started_at']))); }
function studentName(string $u): string { $s=student($u);return $s['name']??$u; }
function nextExamNumber(string $class): string {
  $max=0;foreach(rows('SELECT exam_number FROM students WHERE class_code=?',[$class]) as $r){if(preg_match('/-(\d+)$/',(string)$r['exam_number'],$m))$max=max($max,(int)$m[1]);}
  return $class.'-'.str_pad((string)($max+1),2,'0',STR_PAD_LEFT);
}
function ensureExamNumbers(): void {
  foreach(rows("SELECT username,class_code FROM students WHERE exam_number='' OR exam_number IS NULL ORDER BY class_code,username") as $r){$no=nextExamNumber($r['class_code']);runq('UPDATE students SET exam_number=? WHERE username=?',[$no,$r['username']]);}
}
function cleanAnswers($v): array { $o=[];foreach((array)$v as $k=>$x){$x=cleanLetters($x);if($x!=='')$o[(string)$k]=$x;}return $o; }
function finalise(string $u,string $key,$answers,string $note=''): array {
  $old=resultRow($u,$key);if($old){$s=sessionRow($u,$key);return ['benar'=>(int)$old['correct_count'],'total'=>count(json_decode($s['question_order']??'[]',true)?:[]),'skor'=>(float)$old['score']];}
  $p=parseKey($key);$s=sessionRow($u,$key);$answers=cleanAnswers($answers);$list=qbank($p['grade'],$p['subject']);
  if($s){$ids=json_decode($s['question_order'],true)?:[];$set=array_flip(array_map('strval',$ids));$list=array_values(array_filter($list,fn($q)=>isset($set[(string)$q['question_no']])));}else{$list=qSelect($p['grade'],$p['subject'],false);}
  $correct=0;$points=0;$summary=[];
  foreach($list as $q){$id=(string)$q['question_no'];$pick=$answers[$id]??'';$keyAns=cleanLetters($q['answer_key']);$val=($pick!=='' && $pick===$keyAns)?1:0;$points+=$val;if($val===1)$correct++;$summary[]=$id.':'.($pick?:'-');}
  $score=count($list)?(int)round($points/count($list)*100):0;
  runq('INSERT INTO exam_results(username,subject_key,submitted_at,student_name,answer_summary,correct_count,score,note) VALUES(?,?,?,?,?,?,?,?)',[$u,$key,date('Y-m-d H:i:s'),studentName($u),implode(', ',$summary),$correct,$score,substr($note,0,300)]);
  return ['benar'=>$correct,'total'=>count($list),'skor'=>$score];
}
function studentMenu(string $u): array {
  $st=student($u);$g=gradeOf($st['class_code']??'');if(!$g)return [];$out=[];
  foreach(subjects()[$g] as $m){$key=subjectKey($g,$m);$session=sessionRow($u,$key);$result=resultRow($u,$key);$count=count(qSelect($g,$m,false));
    if(!$result && $session && remaining($session)<=0){$r=finalise($u,$key,json_decode($session['answers'],true)?:[],'Waktu habis (dinilai dari jawaban tersimpan)');$result=['score'=>$r['skor'],'correct_count'=>$r['benar']];}
    $out[]=['nama'=>$m,'kelas'=>$g,'kode'=>$st['class_code'],'jumlah'=>$count,'selesai'=>(bool)$result,'skor'=>$result?(float)$result['score']:null,'benar'=>$result?(int)$result['correct_count']:null,'total'=>$session?count(json_decode($session['question_order'],true)?:[]):$count,'berjalan'=>(bool)$session&&!$result];
  }return $out;
}
function adminCheck(string $token): array { return auth($token,true); }
function adminStudents(): array { $out=[];foreach(rows('SELECT * FROM students ORDER BY class_code,name') as $s){$g=gradeOf($s['class_code']);$out[]=['username'=>$s['username'],'password'=>passwordDecrypt($s['password_cipher']??null),'nama'=>$s['name'],'kelas'=>$g?$s['class_code']:'','tingkat'=>$g,'noUjian'=>$s['exam_number']];}return $out; }
function suggestRooms(array $counts,string $mode): array {
  $queues=[];foreach($counts as $c=>$n){$queues[$c[0]][]=['kode'=>$c,'n'=>$n];}ksort($queues);$rooms=[];$total=fn($a)=>array_sum(array_column($a,'n'));$active=function()use(&$queues){return array_values(array_filter(array_keys($queues),fn($t)=>count($queues[$t])>0));};$take=function($t)use(&$queues){return array_splice($queues[$t],0,2);};$emit=function($l,$r)use(&$rooms,$total){$n=max(1,(int)ceil(max($total($l),$total($r))/16));for($i=0;$i<$n;$i++)$rooms[]=['ruang'=>'Ruang '.(count($rooms)+1),'kiri'=>array_column($l,'kode'),'kanan'=>array_column($r,'kode')];};
  if($mode==='beda'){while(count($a=$active())>=2){$best=null;foreach($a as $i=>$x)foreach(array_slice($a,$i+1) as $y){$sx=$total($queues[$x]);$sy=$total($queues[$y]);$score=min($sx,$sy);$far=abs((int)$x-(int)$y);if(!$best||$score>$best['score']||($score===$best['score']&&$far>$best['far']))$best=['x'=>$x,'y'=>$y,'score'=>$score,'far'=>$far];}$emit($take($best['x']),$take($best['y']));}}
  foreach($active() as $t)while($queues[$t]){$left=array_splice($queues[$t],0,min(2,(int)ceil(count($queues[$t])/2)));$right=array_splice($queues[$t],0,2);$emit($left,$right);}return $rooms;
}

try {
  initAdmins();
  $body=json_decode(file_get_contents('php://input'),true)?:[];
  $action=(string)($body['action']??$_GET['action']??'');$args=$body['args']??[];
  if(!is_array($args))$args=[];
  $token=(string)($args[0]??'');$result=null;
  switch($action){
    case 'login':
      $u=trim((string)($args[0]??''));$p=(string)($args[1]??'');if(!$u||!$p){$result=['ok'=>false,'pesan'=>'Username dan password wajib diisi.'];break;}
      $a=one('SELECT * FROM admins WHERE username=? AND active=1',[$u]);$s=student($u);$role='';$name='';
      if($a&&password_verify($p,$a['password_hash'])){$role='admin';$name=$a['name'];}elseif($s&&password_verify($p,$s['password_hash'])){$role='student';$name=$s['name'];}else{$result=['ok'=>false,'pesan'=>'Username atau password salah.'];break;}
      runq('DELETE FROM user_sessions WHERE username=?',[$u]);$t=bin2hex(random_bytes(18));$t=substr($t,0,8).'-'.substr($t,8,4).'-'.substr($t,12,4).'-'.substr($t,16,4).'-'.substr($t,20,12);
      $hours = max(1, (int)$cfg['app']['session_hours']);
      runq('INSERT INTO user_sessions(token,username,role,expires_at) VALUES(?,?,?,DATE_ADD(NOW(), INTERVAL '.$hours.' HOUR))', [$t, $u, $role]);


      $result=['ok'=>true,'token'=>$t,'nama'=>$name];if($role==='admin')$result['admin']=true;else $result['mapel']=studentMenu($u);break;
    case 'logout': runq('DELETE FROM user_sessions WHERE token=?',[$token]);$result=true;break;
    case 'pulihkanSesi':
      $ss=auth($token);if($ss['role']==='admin'){$a=one('SELECT name FROM admins WHERE username=?',[$ss['username']]);$result=['admin'=>true,'nama'=>$a['name']??'Administrator'];}else{$result=['nama'=>studentName($ss['username']),'mapel'=>studentMenu($ss['username'])];}break;
    case 'getLogo': $id=$cfg['app']['logo_drive_id'];$url='https://drive.google.com/uc?export=download&id='.rawurlencode($id);[$bin,$ct]=fetchRemote($url);$result=$bin?'data:'.$ct.';base64,'.base64_encode($bin):'';break;
    case 'getGambar':
      $ss=auth($token);$m=(string)($args[1]??'');$id=(string)($args[2]??'');if($ss['role']!=='student')fail('Akses ditolak.',403);$st=student($ss['username']);$g=gradeOf($st['class_code']??'');$q=one('SELECT image_ref FROM questions WHERE grade=? AND subject=? AND question_no=?',[$g,$m,$id]);$ref=$q['image_ref']??'';
      if(preg_match('/[-\w]{25,}/',$ref,$mm)){$url='https://drive.google.com/uc?export=download&id='.$mm[0];[$bin,$ct]=fetchRemote($url);$result=$bin?'data:'.$ct.';base64,'.base64_encode($bin):'';}else $result=$ref;break;
    case 'bukaMapel':
      $ss=auth($token);$m=(string)($args[1]??'');if($ss['role']!=='student')fail('Akses ditolak.',403);$st=student($ss['username']);$g=gradeOf($st['class_code']??'');if(!$g||!validSubject($g,$m))fail('Kelas atau mata pelajaran belum diatur.');$key=subjectKey($g,$m);$res=resultRow($ss['username'],$key);if($res){$ses=sessionRow($ss['username'],$key);$result=['ok'=>true,'sudahSubmit'=>true,'hasil'=>['benar'=>(int)$res['correct_count'],'total'=>count(json_decode($ses['question_order']??'[]',true)?:[]),'skor'=>(float)$res['score']]];break;}
      $num=count(qSelect($g,$m,false));if(!$num){$result=['ok'=>false,'kosong'=>true,'pesan'=>'Soal '.$m.' belum tersedia. Silakan pilih mata pelajaran lain.'];break;}$ses=sessionRow($ss['username'],$key);$r=rulesFor($g,$m);if($ses&&remaining($ses)<=0){$result=['ok'=>true,'sudahSubmit'=>true,'hasil'=>finalise($ss['username'],$key,json_decode($ses['answers'],true)?:[],'Waktu habis (dinilai dari jawaban tersimpan)')];break;}$result=['ok'=>true,'info'=>['total'=>$num,'durasi'=>$ses?(int)$ses['duration_minutes']:$r['durasi']],'berjalan'=>(bool)$ses,'sisaDetik'=>$ses?remaining($ses):$r['durasi']*60];break;
    case 'getSoal':
      $ss=auth($token);if($ss['role']!=='student')fail('Akses ditolak.',403);$m=(string)($args[1]??'');$st=student($ss['username']);$g=gradeOf($st['class_code']??'');if(!$g||!validSubject($g,$m))fail('Mata pelajaran tidak tersedia untuk kelasmu.');$key=subjectKey($g,$m);$res=resultRow($ss['username'],$key);if($res){$result=['selesai'=>true,'hasil'=>['benar'=>(int)$res['correct_count'],'skor'=>(float)$res['score']]];break;}
      $ses=sessionRow($ss['username'],$key);if(!$ses){$rules=rulesFor($g,$m);$picked=qSelect($g,$m,true);$ids=array_map(fn($q)=>(string)$q['question_no'],$picked);$duration=$rules['durasi'];runq('INSERT INTO exam_sessions(username,subject_key,started_at,question_order,answers,duration_minutes) VALUES(?,?,NOW(),?,?,?)',[$ss['username'],$key,json_encode($ids),'{}',$duration]);$ses=sessionRow($ss['username'],$key);}
      $left=remaining($ses);if($left<=0){$result=['selesai'=>true,'waktuHabis'=>true,'hasil'=>finalise($ss['username'],$key,json_decode($ses['answers'],true)?:[],'Waktu habis (dinilai dari jawaban tersimpan)')];break;}
      $ids=json_decode($ses['question_order'],true)?:[];$all=qbank($g,$m);$by=[];foreach($all as $q)$by[(string)$q['question_no']]=$q;$list=[];foreach($ids as $id){if(!isset($by[(string)$id]))continue;$q=$by[(string)$id];$list[]=['id'=>(string)$q['question_no'],'soal'=>$q['question_text'],'tipe'=>$q['question_type'],'rata'=>$q['alignment'],'adaGambar'=>(bool)$q['image_ref'],'opsi'=>['A'=>$q['option_a'],'B'=>$q['option_b'],'C'=>$q['option_c'],'D'=>$q['option_d'],'E'=>$q['option_e']]];}
      $result=['selesai'=>false,'soal'=>$list,'sisaDetik'=>$left,'jawaban'=>json_decode($ses['answers'],true)?:[]];break;
    case 'simpanJawaban':
      $ss=auth($token);if($ss['role']!=='student'){$result=false;break;}$m=(string)($args[1]??'');$st=student($ss['username']);$g=gradeOf($st['class_code']??'');$key=subjectKey($g,$m);$ses=sessionRow($ss['username'],$key);if(!$ses||resultRow($ss['username'],$key)||remaining($ses)<-60){$result=false;break;}runq('UPDATE exam_sessions SET answers=? WHERE id=?',[json_encode(cleanAnswers($args[2]??[])),$ses['id']]);$result=true;break;
    case 'submitJawaban':
      $ss=auth($token);if($ss['role']!=='student')fail('Akses ditolak.',403);$m=(string)($args[1]??'');$st=student($ss['username']);$g=gradeOf($st['class_code']??'');$key=subjectKey($g,$m);$ses=sessionRow($ss['username'],$key);$ans=$args[2]??[];if($ses&&remaining($ses)<-60)$ans=json_decode($ses['answers'],true)?:[];$result=finalise($ss['username'],$key,$ans,(string)($args[3]??''));break;
    case 'adminRingkas':
      adminCheck($token);$g=(string)($args[1]??'7');if(!in_array($g,school()['grades'],true))$g='7';$mp=[];foreach(subjects()[$g] as $m){$q=qbank($g,$m);$pg=count(array_filter($q,fn($x)=>typeQ($x)==='PG'));$pgk=count($q)-$pg;$mp[]=['nama'=>$m,'jumlah'=>count($q),'pg'=>$pg,'pgk'=>$pgk];}$result=['kelas'=>$g,'mapel'=>$mp,'siswa'=>(int)(one('SELECT COUNT(*) n FROM students')['n']??0),'daftarKelas'=>school()['grades'],'mapelKelas'=>subjects(),'daftarKode'=>classCodes()];break;
    case 'adminDaftarSiswa': adminCheck($token);$result=adminStudents();break;
    case 'adminSimpanSiswa':
      adminCheck($token);$d=$args[1]??[];$u=trim((string)($d['username']??''));$old=trim((string)($d['lama']??''));$name=trim((string)($d['nama']??''));$pass=(string)($d['password']??'');$cl=fullClass((string)($d['kelas']??''));if(!$name||!$u||!$pass||!$cl)fail('Nama, username, password, dan kelas wajib diisi.');if(preg_match('/\s/',$u))fail('User login tidak boleh mengandung spasi.');if(one('SELECT username FROM admins WHERE username=?',[$u]))fail('Username dipakai admin/guru.');if($old&&$old!==$u)fail('User login tidak dapat diubah.');if($old){if(!student($old))fail('Siswa tidak ditemukan.');$existing=student($old);$exam=$existing['exam_number'];if($existing['class_code']!==$cl)$exam='';if(!$exam)$exam=nextExamNumber($cl);runq('UPDATE students SET name=?,class_code=?,exam_number=?,password_hash=?,password_cipher=? WHERE username=?',[$name,$cl,$exam,password_hash($pass,PASSWORD_DEFAULT),passwordEncrypt($pass),$old]);}else{if(student($u))fail('Username sudah dipakai siswa lain.');$exam=nextExamNumber($cl);runq('INSERT INTO students(username,password_hash,password_cipher,name,class_code,exam_number) VALUES(?,?,?,?,?,?)',[$u,password_hash($pass,PASSWORD_DEFAULT),passwordEncrypt($pass),$name,$cl,$exam]);}$result=['ok'=>true];break;
    case 'adminHapusSiswa': adminCheck($token);$u=(string)($args[1]??'');runq('DELETE FROM students WHERE username=?',[$u]);runq('DELETE FROM user_sessions WHERE username=?',[$u]);$result=true;break;
    case 'adminDaftarSoal':
      adminCheck($token);$g=(string)($args[1]??'');$m=(string)($args[2]??'');if(!validSubject($g,$m))fail('Mata pelajaran tidak dikenal.');$result=[];foreach(qbank($g,$m) as $q)$result[]=['no'=>(int)$q['question_no'],'soal'=>$q['question_text'],'gambar'=>$q['image_ref'],'A'=>$q['option_a'],'B'=>$q['option_b'],'C'=>$q['option_c'],'D'=>$q['option_d'],'kunci'=>$q['answer_key'],'tipe'=>$q['question_type']];break;
    case 'adminSimpanSoal':
      adminCheck($token);$g=(string)($args[1]??'');$m=(string)($args[2]??'');$d=$args[3]??[];if(!validSubject($g,$m))fail('Mata pelajaran tidak dikenal.');$type=($d['tipe']??'')==='PGK'?'PGK':'PG';$q=trim((string)($d['soal']??''));$opts=[];foreach(['A','B','C','D'] as $x)$opts[$x]=trim((string)($d[$x]??''));$key=cleanLetters($d['kunci']??'');if(!$q||in_array('',array_values($opts),true)||!$key||($type==='PG'&&strlen($key)!==1))fail('Lengkapi teks soal, pilihan A-D, dan kunci jawaban.');$no=$d['no']??null;if($no===null||$no===''){$no=(int)(one('SELECT COALESCE(MAX(question_no),0)+1 n FROM questions WHERE grade=? AND subject=?',[$g,$m])['n']??1);runq('INSERT INTO questions(grade,subject,question_no,question_text,image_ref,option_a,option_b,option_c,option_d,option_e,answer_key,question_type) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[$g,$m,$no,$q,trim((string)($d['gambar']??'')),$opts['A'],$opts['B'],$opts['C'],$opts['D'],'',$key,$type]);}else{runq('UPDATE questions SET question_text=?,image_ref=?,option_a=?,option_b=?,option_c=?,option_d=?,answer_key=?,question_type=? WHERE grade=? AND subject=? AND question_no=?',[$q,trim((string)($d['gambar']??'')),$opts['A'],$opts['B'],$opts['C'],$opts['D'],$key,$type,$g,$m,(int)$no]);}$result=['ok'=>true,'no'=>(int)$no];break;
    case 'adminHapusSoal': adminCheck($token);$g=(string)($args[1]??'');$m=(string)($args[2]??'');$no=(int)($args[3]??0);runq('DELETE FROM questions WHERE grade=? AND subject=? AND question_no=?',[$g,$m,$no]);$result=true;break;
    case 'adminAturan':
      adminCheck($token);$list=[];foreach(rows('SELECT * FROM exam_rules ORDER BY grade,subject') as $r)$list[]=['kelas'=>$r['grade'],'mapel'=>$r['subject'],'durasi'=>$r['duration_minutes'],'pg'=>$r['pg_count'],'pgk'=>$r['pgk_count']];$result=['tampilNilai'=>showScore(),'baris'=>$list,'bawaan'=>['durasi'=>$cfg['app']['default_duration'],'pg'=>$cfg['app']['default_pg'],'pgk'=>$cfg['app']['default_pgk']],'daftarKelas'=>school()['grades'],'mapelKelas'=>subjects(),'daftarKode'=>classCodes()];break;
    case 'adminSimpanAturan':
      adminCheck($token);$d=$args[1]??[];$g=(string)($d['kelas']??'');if($g!=='*'&&!in_array($g,school()['grades'],true))fail('Kelas tidak dikenal.');db()->beginTransaction();runq('DELETE FROM exam_rules WHERE grade=?',[$g]);foreach(($d['rows']??[]) as $r){$m=$g==='*'?'*':(string)($r['mapel']??'');if($g!=='*'&&!validSubject($g,$m))fail('Mata pelajaran tidak dikenal.');$dur=($r['durasi']??'')===''?null:(int)$r['durasi'];$pg=($r['pg']??'')===''?null:(int)$r['pg'];$pgk=($r['pgk']??'')===''?null:(int)$r['pgk'];if($g==='*'&&(!$dur||$pg===null||$pgk===null))fail('Aturan default wajib lengkap.');runq('INSERT INTO exam_rules(grade,subject,duration_minutes,pg_count,pgk_count) VALUES(?,?,?,?,?)',[$g,$m,$dur,$pg,$pgk]);}db()->commit();$result=['ok'=>true];break;
    case 'adminRekapNilai':
      adminCheck($token);$g=(string)($args[1]??'7');if(!in_array($g,school()['grades'],true))$g='7';$out=[];$map=subjects()[$g];foreach(rows('SELECT * FROM students WHERE class_code LIKE ? ORDER BY class_code,name',[$g.'%']) as $s){$vals=[];$scores=[];foreach(rows('SELECT * FROM exam_results WHERE username=?',[$s['username']]) as $r){$p=parseKey($r['subject_key']);if($p['grade']===$g){$vals[$p['subject']]=['skor'=>(float)$r['score'],'benar'=>(int)$r['correct_count'],'total'=>count(array_filter(explode(', ',$r['answer_summary']??''))),'catatan'=>$r['note']];$scores[]=(float)$r['score'];}}$out[]=['username'=>$s['username'],'nama'=>$s['name'],'kelas'=>$s['class_code'],'noUjian'=>$s['exam_number'],'nilai'=>$vals,'selesai'=>count($scores),'rata'=>$scores?round(array_sum($scores)/count($scores),1):null];}$result=['tingkat'=>$g,'mapel'=>$map,'siswa'=>$out,'daftarKelas'=>school()['grades'],'mapelKelas'=>subjects(),'daftarKode'=>classCodes()];break;
    case 'adminDataKartu':
      adminCheck($token);ensureExamNumbers();$rooms=[];foreach(rows('SELECT * FROM exam_rooms ORDER BY id') as $r)$rooms[]=['ruang'=>$r['room_name'],'kiri'=>json_decode($r['left_classes'],true)?:[],'kanan'=>json_decode($r['right_classes'],true)?:[]];$seats=rows('SELECT * FROM room_seating ORDER BY room_name,desk_no,side');$den=array_map(fn($r)=>['ruang'=>$r['room_name'],'meja'=>(int)$r['desk_no'],'sisi'=>$r['side'],'username'=>$r['username'],'kelas'=>$r['class_code']],$seats);$result=['siswa'=>adminStudents(),'ruang'=>$rooms,'denah'=>$den,'mejaPerRuang'=>16,'kolomMeja'=>4,'daftarKelas'=>school()['grades'],'mapelKelas'=>subjects(),'daftarKode'=>classCodes()];break;
    case 'adminSaranRuang':
      adminCheck($token);$counts=[];foreach(rows('SELECT class_code,COUNT(*) n FROM students GROUP BY class_code') as $r)if(fullClass($r['class_code']))$counts[$r['class_code']]=(int)$r['n'];$result=suggestRooms($counts,(string)($args[1]??'beda'));break;
    case 'adminSimpanRuang':
      adminCheck($token);$list=$args[1]??[];$clean=[];$names=[];foreach($list as $r){$name=trim((string)($r['ruang']??''));$l=array_values(array_unique(array_map('strtoupper',(array)($r['kiri']??[]))));$rr=array_values(array_unique(array_map('strtoupper',(array)($r['kanan']??[]))));if(!$name||isset($names[strtolower($name)]))fail('Nama ruang kosong atau duplikat.');$names[strtolower($name)]=1;if(count($l)>4||count($rr)>4||(!$l&&!$rr)||array_intersect($l,$rr))fail('Pengaturan kelas ruang tidak valid.');foreach(array_merge($l,$rr) as $c)if(!fullClass($c))fail('Kode kelas tidak valid: '.$c);$clean[]=['ruang'=>$name,'kiri'=>$l,'kanan'=>$rr];}
      $students=rows('SELECT username,name,class_code FROM students ORDER BY name');$queues=[];foreach($students as $s)if(fullClass($s['class_code']))$queues[$s['class_code']][]=$s;$den=[];foreach($clean as $r)foreach(['kiri','kanan'] as $side){$classes=array_values(array_filter($r[$side],fn($c)=>!empty($queues[$c])));for($desk=1;$desk<=16;$desk++){if(!$classes)break;$pick=null;for($j=0;$j<count($classes);$j++){$c=$classes[($desk-1+$j)%count($classes)];if(!empty($queues[$c])){$pick=$c;break;}}if(!$pick)break;$s=array_shift($queues[$pick]);$den[]=['ruang'=>$r['ruang'],'meja'=>$desk,'sisi'=>$side,'username'=>$s['username'],'kelas'=>$pick];}}
      db()->beginTransaction();runq('DELETE FROM exam_rooms');runq('DELETE FROM room_seating');foreach($clean as $r)runq('INSERT INTO exam_rooms(room_name,left_classes,right_classes) VALUES(?,?,?)',[$r['ruang'],json_encode($r['kiri']),json_encode($r['kanan'])]);foreach($den as $d)runq('INSERT INTO room_seating(room_name,desk_no,side,username,class_code) VALUES(?,?,?,?,?)',[$d['ruang'],$d['meja'],$d['sisi'],$d['username'],$d['kelas']]);db()->commit();$warnings=[];foreach($queues as $c=>$q)if($q)$warnings[]='Kelas '.$c.': '.count($q).' siswa belum mendapat tempat.';$result=['ok'=>true,'ruang'=>$clean,'denah'=>$den,'peringatan'=>$warnings];break;
    case 'adminDaftarSesi':
      adminCheck($token);$list=[];foreach(rows('SELECT * FROM exam_sessions ORDER BY started_at DESC') as $s){$p=parseKey($s['subject_key']);$st=student($s['username']);$res=resultRow($s['username'],$s['subject_key']);$ans=json_decode($s['answers'],true)?:[];$left=remaining($s);$list[]=['username'=>$s['username'],'nama'=>$st['name']??$s['username'],'kelas'=>$st['class_code']??'','noUjian'=>$st['exam_number']??'','kunci'=>$s['subject_key'],'tingkat'=>$p['grade'],'mapel'=>$p['subject'],'mulai'=>strtotime($s['started_at'])*1000,'durasi'=>(int)$s['duration_minutes'],'sisaDetik'=>max(0,$left),'terjawab'=>count(array_filter($ans)),'total'=>count(json_decode($s['question_order'],true)?:[]),'status'=>$res?(str_starts_with(strtolower($res['note']??''),'pelanggaran')?'pelanggaran':'selesai'):($left>0?'berjalan':'habis'),'adaHasil'=>(bool)$res,'skor'=>$res?(float)$res['score']:null,'benar'=>$res?(int)$res['correct_count']:null,'catatan'=>$res['note']??''];}$result=['sesi'=>$list,'sekarang'=>round(microtime(true)*1000),'daftarKelas'=>school()['grades'],'mapelKelas'=>subjects(),'daftarKode'=>classCodes()];break;
    case 'adminResetSesi':
      $ad=adminCheck($token);$list=$args[1]??[];if(!$list||count($list)>500)fail('Pilih 1–500 sesi untuk direset.');$done=0;$missing=[];db()->beginTransaction();foreach($list as $x){$u=(string)($x['username']??'');$k=(string)($x['kunci']??'');$ses=sessionRow($u,$k);if(!$ses){$missing[]=$u;continue;}$res=resultRow($u,$k);$st=student($u);$p=parseKey($k);$status=$res?(str_starts_with(strtolower($res['note']??''),'pelanggaran')?'pelanggaran':'selesai'):(remaining($ses)>0?'berjalan':'habis');runq('INSERT INTO reset_logs(reset_at,admin_username,username,student_name,class_code,subject_name,status,score,note,answer_summary) VALUES(NOW(),?,?,?,?,?,?,?,?,?)',[$ad['username'],$u,$st['name']??$u,$st['class_code']??'',$p['subject'],$status,$res['score']??null,$res['note']??'', $res['answer_summary']??'']);runq('DELETE FROM exam_sessions WHERE username=? AND subject_key=?',[$u,$k]);runq('DELETE FROM user_sessions WHERE username=?',[$u]);$done++;}db()->commit();$result=['ok'=>true,'sesiDihapus'=>$done,'nilaiDihapus'=>0,'diproses'=>$done,'tidakDitemukan'=>$missing];break;
    case 'adminDaftarHasil':
      adminCheck($token);$list=[];
      foreach(rows('SELECT * FROM exam_results ORDER BY submitted_at DESC, id DESC') as $r){
        $p=parseKey($r['subject_key']);$st=student($r['username']);
        $list[]=['username'=>$r['username'],'nama'=>$st['name']??($r['student_name']?:$r['username']),'kelas'=>$st['class_code']??'','noUjian'=>$st['exam_number']??'','kunci'=>$r['subject_key'],'tingkat'=>$p['grade'],'mapel'=>$p['subject'],'waktu'=>strtotime($r['submitted_at'])*1000,'skor'=>(float)$r['score'],'benar'=>(int)$r['correct_count'],'total'=>null,'catatan'=>$r['note']??'','status'=>str_starts_with(strtolower($r['note']??''),'pelanggaran')?'pelanggaran':'selesai'];
      }
      $result=['hasil'=>$list,'daftarKelas'=>school()['grades'],'mapelKelas'=>subjects(),'daftarKode'=>classCodes()];break;
    case 'adminHapusNilai':
      // Hapus Nilai: HANYA menghapus baris di exam_results. Tabel exam_sessions tidak disentuh
      // (sesi dihapus lewat tab "Sesi ujian"). Tiap penghapusan dicatat di reset_logs.
      $ad=adminCheck($token);$list=$args[1]??[];if(!is_array($list)||!$list||count($list)>500)fail('Pilih 1–500 nilai untuk dihapus.');
      $done=0;$missing=[];db()->beginTransaction();
      foreach($list as $x){
        $u=(string)($x['username']??'');$k=(string)($x['kunci']??'');$res=resultRow($u,$k);
        if(!$res){$missing[]=$u;continue;}
        $st=student($u);$p=parseKey($k);$status=str_starts_with(strtolower($res['note']??''),'pelanggaran')?'pelanggaran':'selesai';
        $cat=substr('[Hapus nilai] '.($res['note']??''),0,300);
        runq('INSERT INTO reset_logs(reset_at,admin_username,username,student_name,class_code,subject_name,status,score,note,answer_summary) VALUES(NOW(),?,?,?,?,?,?,?,?,?)',[$ad['username'],$u,$st['name']??$res['student_name'],$st['class_code']??'',$p['subject'],$status,$res['score'],$cat,$res['answer_summary']??'']);
        runq('DELETE FROM exam_results WHERE username=? AND subject_key=?',[$u,$k]);
        $done++;
      }
      db()->commit();$result=['ok'=>true,'nilaiDihapus'=>$done,'tidakDitemukan'=>$missing];break;
    case 'adminHapusRiwayat':
      // Menghapus baris riwayat di reset_logs (hanya tabel ini). args[1] = array id, atau 'semua'.
      adminCheck($token);$sel=$args[1]??[];
      if($sel==='semua'){$n=runq('DELETE FROM reset_logs');$result=['ok'=>true,'dihapus'=>$n];break;}
      if(!is_array($sel)||!$sel||count($sel)>1000)fail('Pilih 1–1000 riwayat untuk dihapus.');
      $ids=array_values(array_unique(array_filter(array_map('intval',$sel),fn($i)=>$i>0)));if(!$ids)fail('Riwayat tidak valid.');
      $n=runq('DELETE FROM reset_logs WHERE id IN ('.implode(',',array_fill(0,count($ids),'?')).')',$ids);
      $result=['ok'=>true,'dihapus'=>$n];break;
    case 'adminRiwayatReset':
      adminCheck($token);$limit=min(1000,max(1,(int)($args[1]??300)));$list=[];foreach(rows('SELECT * FROM reset_logs ORDER BY id DESC LIMIT '.$limit) as $r)$list[]=['id'=>(int)$r['id'],'waktu'=>strtotime($r['reset_at'])*1000,'admin'=>$r['admin_username'],'username'=>$r['username'],'nama'=>$r['student_name'],'kelas'=>$r['class_code'],'mapel'=>$r['subject_name'],'status'=>$r['status'],'skor'=>$r['score']===null?null:(float)$r['score'],'catatan'=>$r['note']];$result=['log'=>$list];break;
    case 'adminAturNomorUjian':
      adminCheck($token);$list=$args[1]??[];$used=[];foreach($list as $x){$u=(string)$x['username'];$no=(string)$x['noUjian'];if(!$no||strlen($no)>30||!preg_match('/^[A-Za-z0-9._\/-]+$/',$no))fail('Nomor ujian tidak valid.');if(isset($used[strtoupper($no)]))fail('Nomor ujian ganda.');$used[strtoupper($no)]=$u;}foreach($list as $x){$other=one('SELECT username FROM students WHERE UPPER(exam_number)=UPPER(?) AND username<>?',[$x['noUjian'],$x['username']]);if($other&&!isset(array_flip(array_column($list,'username'))[$other['username']]))fail('Nomor ujian sudah dipakai siswa lain.');}foreach($list as $x)runq('UPDATE students SET exam_number=? WHERE username=?',[$x['noUjian'],$x['username']]);$result=['ok'=>true,'diubah'=>count($list),'tidakDitemukan'=>[]];break;
    case 'adminGantiPasswordMassal':
      adminCheck($token);$list=$args[1]??[];$opt=$args[2]??[];if(!$list||count($list)>2000)fail('Pilih 1–2000 siswa.');$changed=0;$missing=[];foreach($list as $x){$u=(string)($x['username']??'');$p=(string)($x['password']??'');if(strlen($p)<4)fail('Password minimal 4 karakter.');if(student($u)){runq('UPDATE students SET password_hash=?,password_cipher=? WHERE username=?',[password_hash($p,PASSWORD_DEFAULT),passwordEncrypt($p),$u]);if(!empty($opt['keluarkan']))runq('DELETE FROM user_sessions WHERE username=?',[$u]);$changed++;}else $missing[]=$u;}$result=['ok'=>true,'diubah'=>$changed,'tidakDitemukan'=>$missing];break;
    case 'adminPerbaikiUsernameGanda': adminCheck($token);$result=['ok'=>true,'diubah'=>0,'daftar'=>[],'denahDiperbarui'=>false];break;
    case 'adminDashboard':
      adminCheck($token);$list=[];
      foreach(rows('SELECT s.*,st.name AS sname,st.class_code AS scls,st.exam_number AS sexam FROM exam_sessions s LEFT JOIN students st ON st.username=s.username WHERE NOT EXISTS (SELECT 1 FROM exam_results r WHERE r.username=s.username AND r.subject_key=s.subject_key) ORDER BY s.started_at ASC') as $s){
        $left=remaining($s);if($left<=0)continue;
        $p=parseKey($s['subject_key']);$ans=json_decode($s['answers'],true)?:[];
        $list[]=['username'=>$s['username'],'nama'=>$s['sname']??$s['username'],'kelas'=>$s['scls']??'','noUjian'=>$s['sexam']??'','mapel'=>$p['subject'],'tingkat'=>$p['grade'],'sisaDetik'=>$left,'terjawab'=>count(array_filter($ans)),'total'=>count(json_decode($s['question_order'],true)?:[])];
      }
      $tot=one('SELECT COUNT(*) c FROM students');$done=one('SELECT COUNT(*) c FROM exam_results WHERE DATE(submitted_at)=?',[date('Y-m-d')]);
      $result=['ok'=>true,'sesi'=>$list,'jumlahSiswa'=>(int)$tot['c'],'selesaiHariIni'=>(int)$done['c']];break;
    case 'adminSimpanTampilNilai':
      adminCheck($token);setting('show_score');$v=!empty($args[1])?'1':'0';
      runq('INSERT INTO app_settings(k,v) VALUES(?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)',['show_score',$v]);
      $result=['ok'=>true,'tampilNilai'=>$v==='1'];break;
    case 'adminImportSiswa':
      adminCheck($token);@set_time_limit(120);
      $list=$args[1]??[];$opt=$args[2]??[];
      if(!is_array($list)||!$list)fail('Tidak ada data siswa untuk diimpor.');
      if(count($list)>100)fail('Maksimal 100 baris per permintaan.');
      $update=!empty($opt['perbarui']);$added=0;$updated=0;$skipped=0;$errors=[];
      db()->beginTransaction();
      foreach($list as $x){
        $row=(int)($x['baris']??0);$u=trim((string)($x['username']??''));$name=trim((string)($x['nama']??''));
        $pass=(string)($x['password']??'');$cl=fullClass((string)($x['kelas']??''));$exam=trim((string)($x['noUjian']??''));
        $old=$u!==''?student($u):null;
        if(!$name||!$u||!$cl){$errors[]=['baris'=>$row,'pesan'=>'Nama, username, dan kelas (mis. 7A) wajib diisi.'];continue;}
        if($pass===''&&!($old&&$update)){$errors[]=['baris'=>$row,'pesan'=>'Password wajib diisi untuk siswa baru.'];continue;}
        if(preg_match('/\s/',$u)){$errors[]=['baris'=>$row,'pesan'=>'Username tidak boleh mengandung spasi.'];continue;}
        if(strlen($u)>100||strlen($name)>180){$errors[]=['baris'=>$row,'pesan'=>'Username atau nama terlalu panjang.'];continue;}
        if(one('SELECT username FROM admins WHERE username=?',[$u])){$errors[]=['baris'=>$row,'pesan'=>"Username '$u' dipakai admin/guru."];continue;}
        if($exam!==''){
          if(strlen($exam)>30||!preg_match('/^[A-Za-z0-9._\/-]+$/',$exam)){$errors[]=['baris'=>$row,'pesan'=>'Format nomor ujian tidak valid.'];continue;}
          if(one('SELECT username FROM students WHERE exam_number=? AND username<>?',[$exam,$u])){$errors[]=['baris'=>$row,'pesan'=>"Nomor ujian '$exam' sudah dipakai siswa lain."];continue;}
        }
        if($old){
          if(!$update){$skipped++;$errors[]=['baris'=>$row,'pesan'=>"Username '$u' sudah terdaftar (dilewati)."];continue;}
          if($exam==='')$exam=($old['class_code']===$cl)?(string)$old['exam_number']:'';
          if($exam==='')$exam=nextExamNumber($cl);
          if($pass!=='')runq('UPDATE students SET name=?,class_code=?,exam_number=?,password_hash=?,password_cipher=? WHERE username=?',[$name,$cl,$exam,password_hash($pass,PASSWORD_DEFAULT),passwordEncrypt($pass),$u]);
          else runq('UPDATE students SET name=?,class_code=?,exam_number=? WHERE username=?',[$name,$cl,$exam,$u]);
          $updated++;
        }else{
          if($exam==='')$exam=nextExamNumber($cl);
          runq('INSERT INTO students(username,password_hash,password_cipher,name,class_code,exam_number) VALUES(?,?,?,?,?,?)',[$u,password_hash($pass,PASSWORD_DEFAULT),passwordEncrypt($pass),$name,$cl,$exam]);
          $added++;
        }
      }
      db()->commit();
      $result=['ok'=>true,'ditambah'=>$added,'diperbarui'=>$updated,'dilewati'=>$skipped,'galat'=>$errors];break;
    case 'adminImportSoal':
      adminCheck($token);
      $g=(string)($args[1]??'');$m=(string)($args[2]??'');$list=$args[3]??[];$opt=$args[4]??[];
      if(!validSubject($g,$m))fail('Mata pelajaran tidak dikenal.');
      if(!is_array($list)||!$list)fail('Tidak ada soal untuk diimpor.');
      $maxQ=(int)($cfg['app']['max_questions']??500);
      if(count($list)>$maxQ)fail("Maksimal $maxQ soal per mata pelajaran.");
      $replace=(($opt['mode']??'tambah')==='ganti');
      $valid=[];$errors=[];
      foreach($list as $x){
        $row=(int)($x['baris']??0);$q=trim((string)($x['soal']??''));$o=[];
        foreach(['A','B','C','D'] as $h)$o[$h]=trim((string)($x[$h]??''));
        $key=cleanLetters($x['kunci']??'');
        $type=strtoupper(trim((string)($x['tipe']??'')));
        $type=($type==='PGK'||($type===''&&strlen($key)>1))?'PGK':'PG';
        if($q===''||in_array('',array_values($o),true)){$errors[]=['baris'=>$row,'pesan'=>'Teks soal dan pilihan A–D wajib diisi.'];continue;}
        if($key===''){$errors[]=['baris'=>$row,'pesan'=>'Kunci jawaban kosong atau tidak valid (gunakan A–D).'];continue;}
        if($type==='PG'&&strlen($key)!==1){$errors[]=['baris'=>$row,'pesan'=>'Soal PG hanya boleh satu kunci jawaban.'];continue;}
        $valid[]=['q'=>$q,'o'=>$o,'key'=>$key,'type'=>$type,'img'=>trim((string)($x['gambar']??''))];
      }
      if(!$valid)fail('Tidak ada baris soal yang valid untuk diimpor.');
      db()->beginTransaction();
      if($replace)runq('DELETE FROM questions WHERE grade=? AND subject=?',[$g,$m]);
      $cur=one('SELECT COUNT(*) c, COALESCE(MAX(question_no),0) mx FROM questions WHERE grade=? AND subject=?',[$g,$m]);
      if((int)$cur['c']+count($valid)>$maxQ)fail("Total soal akan melebihi batas $maxQ per mata pelajaran.");
      $no=(int)$cur['mx'];$first=$no+1;
      foreach($valid as $v){
        $no++;
        runq('INSERT INTO questions(grade,subject,question_no,question_text,image_ref,option_a,option_b,option_c,option_d,option_e,answer_key,question_type) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          [$g,$m,$no,$v['q'],$v['img'],$v['o']['A'],$v['o']['B'],$v['o']['C'],$v['o']['D'],'',$v['key'],$v['type']]);
      }
      db()->commit();
      $result=['ok'=>true,'ditambah'=>count($valid),'dilewati'=>count($errors),'galat'=>$errors,'nomorAwal'=>$first,'nomorAkhir'=>$no,'mode'=>$replace?'ganti':'tambah'];break;
    case 'adminHapusSiswaMassal':
      adminCheck($token);
      $list=$args[1]??[];
      if(!is_array($list)||!$list)fail('Pilih minimal satu siswa untuk dihapus.');
      $list=array_values(array_unique(array_filter(array_map('strval',$list),fn($u)=>$u!=='')));
      if(!$list||count($list)>2000)fail('Pilih 1–2000 siswa.');
      $ph=implode(',',array_fill(0,count($list),'?'));
      db()->beginTransaction();
      $n=runq("DELETE FROM students WHERE username IN ($ph)",$list);
      runq("DELETE FROM user_sessions WHERE username IN ($ph)",$list);
      db()->commit();
      $result=['ok'=>true,'dihapus'=>$n];break;
    case 'adminHapusSoalMassal':
      adminCheck($token);
      $g=(string)($args[1]??'');$m=(string)($args[2]??'');$nos=$args[3]??[];
      if(!validSubject($g,$m))fail('Mata pelajaran tidak dikenal.');
      if(!is_array($nos)||!$nos)fail('Pilih minimal satu soal untuk dihapus.');
      $nos=array_values(array_unique(array_filter(array_map('intval',$nos),fn($n)=>$n>0)));
      if(!$nos)fail('Nomor soal tidak valid.');
      if(count($nos)>(int)($cfg['app']['max_questions']??500))fail('Terlalu banyak soal dipilih.');
      $ph=implode(',',array_fill(0,count($nos),'?'));
      $n=runq("DELETE FROM questions WHERE grade=? AND subject=? AND question_no IN ($ph)",array_merge([$g,$m],$nos));
      $result=['ok'=>true,'dihapus'=>$n];break;
    default: fail('Aksi API tidak dikenal: '.$action,404);
  }
  if(!str_starts_with((string)$action,'admin')&&!showScore())$result=hideScores($result);
  out($result);
} catch(Throwable $e) {
  try { if(db()->inTransaction()) db()->rollBack(); } catch(Throwable $ignored) {}
  http_response_code(400);out(['error'=>$e->getMessage()]);
}