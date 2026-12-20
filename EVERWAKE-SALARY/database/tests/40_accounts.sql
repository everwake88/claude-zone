-- HR accounts: usernames (existing accounts keep their email), one-time password columns
do $$
declare n int;
begin
  insert into salary.hr_users (username, email, name, role, password_hash) values ('first.admin', null, 'First', 'admin', 'x');
  begin
    insert into salary.hr_users (username, name, password_hash) values ('First.Admin', 'Same name, other case', 'x');
    assert false, 'usernames are unique whatever the case';
  exception when unique_violation then null;
  end;
  select count(*) into n from salary.hr_users where username is null;
  assert n = 0, 'every account has a username';
  assert (select must_change_password = false and pw_version = 0 and temp_hash is null
            from salary.hr_users where username = 'first.admin'), 'a new account starts with no one-time password';
  delete from salary.hr_users where username = 'first.admin';
end $$;
