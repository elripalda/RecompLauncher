// What a simulator's own loader (dyld_sim) has for the place the games part changes, and whether it can be changed.
#include <stdio.h>
#include <string.h>
#include <execinfo.h>
#include <sys/mman.h>
#include <mach/mach.h>
#include <mach-o/loader.h>
#include <mach-o/nlist.h>
__asm__(".global _raw_protect\n_raw_protect:\nmov x16, #-0xe\nsvc #0x80\nret\n");
kern_return_t raw_protect(mach_port_name_t t, mach_vm_address_t a, mach_vm_size_t s, boolean_t m, vm_prot_t p);

static void look(struct mach_header_64 *h) {
  struct load_command *lc = (void *)(h + 1);
  struct symtab_command *st = 0;
  struct segment_command_64 *le = 0;
  for (unsigned i = 0; i < h->ncmds; i++, lc = (void *)((char *)lc + lc->cmdsize)) {
    if (lc->cmd == LC_ID_DYLINKER) printf("loader %s\n", (char *)lc + ((struct dylinker_command *)lc)->name.offset);
    if (lc->cmd == LC_SOURCE_VERSION) printf("source %llu.%llu\n", ((struct source_version_command *)lc)->version >> 40, (((struct source_version_command *)lc)->version >> 30) & 0x3ff);
    if (lc->cmd == LC_SYMTAB) st = (void *)lc;
    if (lc->cmd == LC_SEGMENT_64 && !strcmp(((struct segment_command_64 *)lc)->segname, "__LINKEDIT")) le = (void *)lc;
  }
  if (!st || !le) { printf("no symbols\n"); return; }
  char *base = (char *)h + le->vmaddr - le->fileoff;
  struct nlist_64 *s = (void *)(base + st->symoff);
  char *names = base + st->stroff;
  printf("%u symbols\n", st->nsyms);
  for (unsigned i = 0; i < st->nsyms; i++) {
    char *n = names + s[i].n_un.n_strx;
    if (strstr(n, "sVersionMap")) printf("  %s\n", n);
    if (!strstr(n, "oadableIntoProcess")) continue;
    vm_address_t at = (vm_address_t)h + s[i].n_value, r = at;
    vm_size_t len = 0; natural_t depth = 9999; struct vm_region_submap_short_info_64 in; mach_msg_type_number_t c = VM_REGION_SUBMAP_SHORT_INFO_COUNT_64;
    kern_return_t k = vm_region_recurse_64(mach_task_self(), &r, &len, &depth, (void *)&in, &c);
    printf("  %s type %x at +%llx region %d prot %d max %d share %d\n", n, s[i].n_type, s[i].n_value, k, in.protection, in.max_protection, in.share_mode);
    printf("    raw protect rw+copy: %d\n", raw_protect(mach_task_self(), at, 8, 0, PROT_READ | PROT_WRITE | VM_PROT_COPY));
    printf("    raw protect r+x: %d\n", raw_protect(mach_task_self(), at, 8, 0, PROT_READ | PROT_EXEC));
    printf("    libc protect rw+copy: %d\n", vm_protect(mach_task_self(), at, 8, 0, PROT_READ | PROT_WRITE | VM_PROT_COPY));
    printf("    libc protect r+x: %d\n", vm_protect(mach_task_self(), at, 8, 0, PROT_READ | PROT_EXEC));
  }
}

int main(void) {
  void *f[64]; int n = backtrace(f, 64);
  struct mach_header_64 *done = 0;
  for (int i = 0; i < n; i++) {
    struct mach_header_64 *h = (void *)((vm_address_t)f[i] & ~(vm_address_t)PAGE_MASK);
    while (h->magic != MH_MAGIC_64) h = (void *)((char *)h - PAGE_SIZE);
    if (h == done || h->filetype != MH_DYLINKER) continue;
    done = h; look(h); fflush(stdout);
  }
  return 0;
}
