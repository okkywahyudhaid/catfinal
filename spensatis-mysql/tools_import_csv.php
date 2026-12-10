<?php
// Import CSV ke MySQL. Jalankan dari terminal: php tools_import_csv.php students data_siswa.csv
// atau: php tools_import_csv.php questions bank_soal.csv
$root=__DIR__; $cfg=require $root.'/config/config.php';$local=$root.'/config/config.local.php';if(is_file($local))$cfg=array_replace_recursive($cfg,require $local);
if($argc<3){fwrite(STDERR,"Pemakaian: php tools_import_csv.php students|questions file.csv\n");exit(1);}
[$script,$type,$file]=$argv;if(!is_file($file)){fwrite(STDERR,"File CSV tidak ditemukan.\n");exit(1);}
$d=$cfg['db'];$pdo=new PDO("mysql:host={$d['host']};port={$d['port']};dbname={$d['name']};charset=utf8mb4",$d['user'],$d['pass'],[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION]);
$f=fopen($file,'r');$header=fgetcsv($f,0,',');$header=array_map(fn($x)=>strtolower(trim((string)$x)), $header);$n=0;
while(($row=fgetcsv($f,0,','))!==false){$r=[];foreach($header as $i=>$k)$r[$k]=$row[$i]??'';
 if($type==='students'){
  $u=trim($r['username']??'');$p=(string)($r['password']??'');$name=trim($r['nama']??$r['name']??'');$cl=strtoupper(trim($r['kelas']??$r['class_code']??''));$exam=trim($r['no_ujian']??$r['exam_number']??'');
  if(!$u||!$p||!$name||!preg_match('/^[789][A-H]$/',$cl))continue;
  $key=(string)($cfg['app']['app_key']??'');if(strlen($key)<32){fwrite(STDERR,"APP_KEY belum diatur di config.local.php.\n");exit(1);}$iv=random_bytes(12);$tag='';$cipher=openssl_encrypt($p,'aes-256-gcm',hash('sha256',$key,true),OPENSSL_RAW_DATA,$iv,$tag);$encrypted=base64_encode($iv.$tag.$cipher);$q=$pdo->prepare('INSERT INTO students(username,password_hash,password_cipher,name,class_code,exam_number) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash),password_cipher=VALUES(password_cipher),name=VALUES(name),class_code=VALUES(class_code),exam_number=VALUES(exam_number)');$q->execute([$u,password_hash($p,PASSWORD_DEFAULT),$encrypted,$name,$cl,$exam]);$n++;
 }elseif($type==='questions'){
  $g=trim($r['grade']??$r['tingkat']??'');$m=trim($r['subject']??$r['mapel']??'');$no=(int)($r['question_no']??$r['no']??0);$qtext=trim($r['question_text']??$r['soal']??'');$key=preg_replace('/[^A-D]/','',strtoupper($r['answer_key']??$r['kunci']??''));$qt=strtoupper($r['question_type']??$r['tipe']??'PG')==='PGK'?'PGK':'PG';
  if(!$g||!$m||!$no||!$qtext||!$key)continue;
  $q=$pdo->prepare('INSERT INTO questions(grade,subject,question_no,question_text,image_ref,option_a,option_b,option_c,option_d,option_e,answer_key,question_type,alignment) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE question_text=VALUES(question_text),image_ref=VALUES(image_ref),option_a=VALUES(option_a),option_b=VALUES(option_b),option_c=VALUES(option_c),option_d=VALUES(option_d),option_e=VALUES(option_e),answer_key=VALUES(answer_key),question_type=VALUES(question_type),alignment=VALUES(alignment)');
  $q->execute([$g,$m,$no,$qtext,$r['image_ref']??$r['gambar']??'',$r['option_a']??$r['a']??'',$r['option_b']??$r['b']??'',$r['option_c']??$r['c']??'',$r['option_d']??$r['d']??'',$r['option_e']??$r['e']??'',$key,$qt,$r['alignment']??'justify']);$n++;
 }else{fwrite(STDERR,"Jenis import harus students atau questions.\n");exit(1);}
}
fclose($f);echo "Berhasil memproses {$n} baris {$type}.\n";
