// Records every process-creation call made through the C library by the
// process that loads it (DYLD_INSERT_LIBRARIES). One line per call, written
// before the real call so a failed or denied launch is still recorded:
//   <pid>\t<call>\t<path>\t<argv[0]>\x1f<argv[1]>...\n
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define INTERPOSE(replacement, original) \
  __attribute__((used)) static struct { const void *r; const void *o; } \
  interpose_##original __attribute__((section("__DATA,__interpose"))) = { \
    (const void *)(unsigned long)&replacement, (const void *)(unsigned long)&original };

static void record(const char *call, const char *path, char *const argv[]) {
  const char *file = getenv("LAUNCH_TRACE_FILE");
  if (!file) return;
  char line[16384];
  int n = snprintf(line, sizeof line, "%d\t%s\t%s\t", getpid(), call, path ? path : "");
  for (int i = 0; argv && argv[i] && n < (int)sizeof line - 2; i++)
    n += snprintf(line + n, sizeof line - n, "%s%s", i ? "\x1f" : "", argv[i]);
  if (n > (int)sizeof line - 2) n = sizeof line - 2;
  line[n++] = '\n';
  int fd = open(file, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600);
  if (fd < 0) abort(); // an unrecordable launch must not pass silently
  if (write(fd, line, n) != n) abort();
  close(fd);
}

static int t_posix_spawn(pid_t *pid, const char *path, const posix_spawn_file_actions_t *fa,
                         const posix_spawnattr_t *attr, char *const argv[], char *const envp[]) {
  record("posix_spawn", path, argv);
  return posix_spawn(pid, path, fa, attr, argv, envp);
}
static int t_posix_spawnp(pid_t *pid, const char *file, const posix_spawn_file_actions_t *fa,
                          const posix_spawnattr_t *attr, char *const argv[], char *const envp[]) {
  record("posix_spawnp", file, argv);
  return posix_spawnp(pid, file, fa, attr, argv, envp);
}
static int t_execve(const char *path, char *const argv[], char *const envp[]) {
  record("execve", path, argv);
  return execve(path, argv, envp);
}
static pid_t t_fork(void) {
  record("fork", "", NULL);
  return fork();
}
static pid_t t_vfork(void) {
  record("vfork", "", NULL);
  return fork(); // a wrapper cannot return through vfork safely
}
INTERPOSE(t_posix_spawn, posix_spawn)
INTERPOSE(t_posix_spawnp, posix_spawnp)
INTERPOSE(t_execve, execve)
INTERPOSE(t_fork, fork)
INTERPOSE(t_vfork, vfork)
