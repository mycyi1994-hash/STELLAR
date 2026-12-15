

<style>
.markdown-body table {min-width: 100%;width: 100%;display: table;}
thead {min-width: 100%;width: 100%;}
th {min-width: 60%;width: 60%;}
th:last-child {min-width: 20%;width: 20%;}
th:first-child {min-width: 20%;width: 20%;}
</style>



# Scout Report - Orbit7 Codex - 2026-12-15

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| orbit7_backing | Analyzed | 1 | 5 | 0 | 0 | 
| orbit7_clock | Analyzed | 0 | 0 | 0 | 0 | 
| orbit7_factory | Analyzed | 1 | 1 | 0 | 1 | 
| orbit7_guard | Analyzed | 1 | 9 | 0 | 0 | 
| orbit7_hedge | Analyzed | 16 | 6 | 0 | 2 | 
| orbit7_index | Analyzed | 40 | 19 | 0 | 9 | 
| orbit7_lab_fixture | Analyzed | 0 | 3 | 0 | 2 | 
| orbit7_navfeed | Analyzed | 0 | 4 | 0 | 0 | 
| orbit7_oracle | Analyzed | 2 | 16 | 0 | 3 | 
| orbit7_quorum | Analyzed | 4 | 11 | 0 | 1 | 
| orbit7_weighted | Analyzed | 59 | 23 | 0 | 10 | 


Issues found:



- [Unsafe Unwrap](#unsafe-unwrap) (49 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (16 results) (Medium)

- [Dos Unexpected Revert With Storage](#dos-unexpected-revert-with-storage) (25 results) (Medium)

- [Integer Overflow Or Underflow](#integer-overflow-or-underflow) (124 results) (Critical)

- [Front Running](#front-running) (1 results) (Medium)

- [Storage Change Events](#storage-change-events) (34 results) (Enhancement)



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 4 | contracts | [lib.rs:138:32 - 138:84](contracts/oracle/src/lib.rs) |
| 5 | contracts | [lib.rs:140:35 - 140:86](contracts/oracle/src/lib.rs) |
| 6 | contracts | [lib.rs:141:29 - 141:84](contracts/oracle/src/lib.rs) |
| 7 | contracts | [lib.rs:203:30 - 203:80](contracts/oracle/src/lib.rs) |
| 8 | contracts | [lib.rs:213:30 - 213:80](contracts/oracle/src/lib.rs) |
| 10 | contracts | [lib.rs:241:9 - 241:61](contracts/oracle/src/lib.rs) |
| 11 | contracts | [lib.rs:245:9 - 245:59](contracts/oracle/src/lib.rs) |
| 12 | contracts | [lib.rs:250:9 - 250:60](contracts/oracle/src/lib.rs) |
| 13 | contracts | [lib.rs:254:9 - 254:64](contracts/oracle/src/lib.rs) |
| 15 | contracts | [lib.rs:264:33 - 264:84](contracts/oracle/src/lib.rs) |
| 22 | contracts | [lib.rs:83:5 - 83:56](contracts/factory/src/lib.rs) |
| 34 | contracts | [lib.rs:217:17 - 217:50](contracts/hedge/src/lib.rs) |
| 36 | contracts | [lib.rs:306:9 - 306:60](contracts/hedge/src/lib.rs) |
| 37 | contracts | [lib.rs:309:9 - 309:59](contracts/hedge/src/lib.rs) |
| 45 | contracts | [lib.rs:345:23 - 345:56](contracts/hedge/src/lib.rs) |
| 50 | contracts | [lib.rs:127:9 - 127:59](contracts/navfeed/src/lib.rs) |
| 51 | contracts | [lib.rs:131:9 - 131:61](contracts/navfeed/src/lib.rs) |
| 56 | contracts | [lib.rs:152:9 - 152:41](contracts/backing/src/lib.rs) |
| 58 | contracts | [lib.rs:310:5 - 310:56](contracts/index/src/lib.rs) |
| 88 | contracts | [lib.rs:700:21 - 700:48](contracts/index/src/lib.rs) |
| 103 | contracts | [lib.rs:866:25 - 866:42](contracts/index/src/lib.rs) |
| 104 | contracts | [lib.rs:867:25 - 867:51](contracts/index/src/lib.rs) |
| 105 | contracts | [lib.rs:868:25 - 868:51](contracts/index/src/lib.rs) |
| 106 | contracts | [lib.rs:871:25 - 871:55](contracts/index/src/lib.rs) |
| 107 | contracts | [lib.rs:875:26 - 875:50](contracts/index/src/lib.rs) |
| 108 | contracts | [lib.rs:882:30 - 882:62](contracts/index/src/lib.rs) |
| 128 | contracts | [lib.rs:37:5 - 40:18](contracts/lab-fixture/src/lib.rs) |
| 143 | contracts | [lib.rs:315:5 - 315:56](contracts/weighted/src/lib.rs) |
| 151 | contracts | [lib.rs:407:44 - 407:68](contracts/weighted/src/lib.rs) |
| 181 | contracts | [lib.rs:785:21 - 785:48](contracts/weighted/src/lib.rs) |
| 198 | contracts | [lib.rs:958:25 - 958:42](contracts/weighted/src/lib.rs) |
| 199 | contracts | [lib.rs:959:25 - 959:51](contracts/weighted/src/lib.rs) |
| 200 | contracts | [lib.rs:960:25 - 960:51](contracts/weighted/src/lib.rs) |
| 201 | contracts | [lib.rs:963:25 - 963:55](contracts/weighted/src/lib.rs) |
| 202 | contracts | [lib.rs:967:26 - 967:50](contracts/weighted/src/lib.rs) |
| 203 | contracts | [lib.rs:974:30 - 974:62](contracts/weighted/src/lib.rs) |
| 223 | contracts | [lib.rs:140:5 - 140:56](contracts/guard/src/lib.rs) |
| 227 | contracts | [lib.rs:167:17 - 167:37](contracts/guard/src/lib.rs) |
| 228 | contracts | [lib.rs:168:17 - 168:36](contracts/guard/src/lib.rs) |
| 229 | contracts | [lib.rs:256:20 - 256:44](contracts/guard/src/lib.rs) |
| 230 | contracts | [lib.rs:257:24 - 257:54](contracts/guard/src/lib.rs) |
| 233 | contracts | [lib.rs:105:5 - 105:56](contracts/quorum/src/lib.rs) |
| 235 | contracts | [lib.rs:127:21 - 127:50](contracts/quorum/src/lib.rs) |
| 240 | contracts | [lib.rs:201:20 - 201:51](contracts/quorum/src/lib.rs) |
| 241 | contracts | [lib.rs:207:21 - 207:57](contracts/quorum/src/lib.rs) |
| 242 | contracts | [lib.rs:270:29 - 270:80](contracts/quorum/src/lib.rs) |
| 245 | contracts | [lib.rs:303:27 - 303:49](contracts/quorum/src/lib.rs) |


### Assert Violation

**Impact:** Enhancement

**Issue:** Assert causes panic. Instead, return a proper error.

**Description:** Using assert! macro in production code can cause unexpected panics. This violates best practices for smart contract error handling.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/assert-violation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 126 | contracts | [lib.rs:46:9 - 46:83](contracts/lab-fixture/src/lib.rs) |
| 127 | contracts | [lib.rs:47:9 - 47:86](contracts/lab-fixture/src/lib.rs) |



## Resource Management



### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:128:9 - 128:37](contracts/oracle/src/lib.rs) |
| 1 | contracts | [lib.rs:130:9 - 130:37](contracts/oracle/src/lib.rs) |
| 48 | contracts | [lib.rs:75:9 - 75:62](contracts/navfeed/src/lib.rs) |
| 55 | contracts | [lib.rs:146:9 - 146:56](contracts/backing/src/lib.rs) |
| 66 | contracts | [lib.rs:415:5 - 415:50](contracts/index/src/lib.rs) |
| 67 | contracts | [lib.rs:435:5 - 435:50](contracts/index/src/lib.rs) |
| 70 | contracts | [lib.rs:480:5 - 480:54](contracts/index/src/lib.rs) |
| 84 | contracts | [lib.rs:586:9 - 586:54](contracts/index/src/lib.rs) |
| 98 | contracts | [lib.rs:814:9 - 814:54](contracts/index/src/lib.rs) |
| 153 | contracts | [lib.rs:441:5 - 441:50](contracts/weighted/src/lib.rs) |
| 154 | contracts | [lib.rs:461:5 - 461:50](contracts/weighted/src/lib.rs) |
| 157 | contracts | [lib.rs:506:5 - 506:54](contracts/weighted/src/lib.rs) |
| 176 | contracts | [lib.rs:602:5 - 602:50](contracts/weighted/src/lib.rs) |
| 178 | contracts | [lib.rs:659:9 - 661:52](contracts/weighted/src/lib.rs) |
| 193 | contracts | [lib.rs:906:9 - 906:54](contracts/weighted/src/lib.rs) |
| 239 | contracts | [lib.rs:238:13 - 238:41](contracts/quorum/src/lib.rs) |



## DoS



### Dos Unexpected Revert With Storage

**Impact:** Medium

**Issue:** This storage (vector or map) operation is called without access control

**Description:**  It occurs by preventing transactions by other users from being successfully executed forcing the blockchain state to revert to its original state.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unexpected-revert-with-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 9 | contracts | [lib.rs:233:32 - 233:41](contracts/oracle/src/lib.rs) |
| 14 | contracts | [lib.rs:267:17 - 267:26](contracts/oracle/src/lib.rs) |
| 33 | contracts | [lib.rs:245:19 - 245:28](contracts/hedge/src/lib.rs) |
| 35 | contracts | [lib.rs:292:21 - 292:30](contracts/hedge/src/lib.rs) |
| 49 | contracts | [lib.rs:108:17 - 108:26](contracts/navfeed/src/lib.rs) |
| 54 | contracts | [lib.rs:132:18 - 132:27](contracts/backing/src/lib.rs) |
| 57 | contracts | [lib.rs:164:22 - 164:31](contracts/backing/src/lib.rs) |
| 64 | contracts | [lib.rs:393:13 - 393:22](contracts/index/src/lib.rs) |
| 65 | contracts | [lib.rs:414:7 - 414:16](contracts/index/src/lib.rs) |
| 69 | contracts | [lib.rs:476:11 - 476:21](contracts/index/src/lib.rs) |
| 101 | contracts | [lib.rs:870:17 - 870:26](contracts/index/src/lib.rs) |
| 129 | contracts | [lib.rs:82:17 - 82:26](contracts/lab-fixture/src/lib.rs) |
| 150 | contracts | [lib.rs:413:13 - 413:22](contracts/weighted/src/lib.rs) |
| 152 | contracts | [lib.rs:440:7 - 440:16](contracts/weighted/src/lib.rs) |
| 156 | contracts | [lib.rs:502:11 - 502:21](contracts/weighted/src/lib.rs) |
| 175 | contracts | [lib.rs:590:15 - 590:24](contracts/weighted/src/lib.rs) |
| 196 | contracts | [lib.rs:962:17 - 962:26](contracts/weighted/src/lib.rs) |
| 225 | contracts | [lib.rs:176:24 - 176:33](contracts/guard/src/lib.rs) |
| 243 | contracts | [lib.rs:278:17 - 278:26](contracts/quorum/src/lib.rs) |
| 244 | contracts | [lib.rs:303:17 - 303:26](contracts/quorum/src/lib.rs) |


### Dos Unbounded Operation

**Impact:** Medium

**Issue:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided

**Description:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided. This includes loops that do not have a bounded number of iterations, and recursive calls.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unbounded-operation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 85 | contracts | [lib.rs:578:9 - 580:10](contracts/index/src/lib.rs) |
| 102 | contracts | [lib.rs:865:9 - 884:10](contracts/index/src/lib.rs) |
| 177 | contracts | [lib.rs:589:5 - 591:6](contracts/weighted/src/lib.rs) |
| 197 | contracts | [lib.rs:957:9 - 976:10](contracts/weighted/src/lib.rs) |
| 226 | contracts | [lib.rs:166:5 - 182:6](contracts/guard/src/lib.rs) |



## Arithmetic



### Integer Overflow Or Underflow

**Impact:** Critical

**Issue:** Potential for integer arithmetic overflow/underflow. Consider checked, wrapping or saturating arithmetic.

**Description:** An overflow/underflow is typically caught and generates an error. When it is not caught, the operation will result in an inexact result which could lead to serious problems.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/integer-overflow-or-underflow)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | [lib.rs:173:28 - 173:50](contracts/oracle/src/lib.rs) |
| 3 | contracts | [lib.rs:174:20 - 174:65](contracts/oracle/src/lib.rs) |
| 21 | contracts | [basket.rs:42:9 - 42:24](contracts/factory/src/../../weighted/src/basket.rs) |
| 24 | contracts | [lib.rs:228:21 - 228:36](contracts/hedge/src/lib.rs) |
| 25 | contracts | [lib.rs:232:27 - 232:48](contracts/hedge/src/lib.rs) |
| 26 | contracts | [lib.rs:233:13 - 233:58](contracts/hedge/src/lib.rs) |
| 27 | contracts | [lib.rs:235:13 - 235:55](contracts/hedge/src/lib.rs) |
| 28 | contracts | [lib.rs:240:12 - 240:53](contracts/hedge/src/lib.rs) |
| 29 | contracts | [lib.rs:243:9 - 243:35](contracts/hedge/src/lib.rs) |
| 30 | contracts | [lib.rs:244:9 - 244:25](contracts/hedge/src/lib.rs) |
| 31 | contracts | [lib.rs:255:20 - 255:49](contracts/hedge/src/lib.rs) |
| 32 | contracts | [lib.rs:260:8 - 260:43](contracts/hedge/src/lib.rs) |
| 38 | contracts | [lib.rs:315:9 - 315:22](contracts/hedge/src/lib.rs) |
| 39 | contracts | [lib.rs:356:12 - 356:38](contracts/hedge/src/lib.rs) |
| 40 | contracts | [lib.rs:360:9 - 360:22](contracts/hedge/src/lib.rs) |
| 41 | contracts | [lib.rs:361:9 - 361:37](contracts/hedge/src/lib.rs) |
| 42 | contracts | [lib.rs:370:45 - 370:70](contracts/hedge/src/lib.rs) |
| 43 | contracts | [lib.rs:373:45 - 373:70](contracts/hedge/src/lib.rs) |
| 44 | contracts | [lib.rs:380:39 - 380:51](contracts/hedge/src/lib.rs) |
| 52 | contracts | [lib.rs:90:49 - 90:56](contracts/backing/src/lib.rs) |
| 59 | contracts | [lib.rs:330:9 - 330:34](contracts/index/src/lib.rs) |
| 60 | contracts | [lib.rs:354:5 - 354:98](contracts/index/src/lib.rs) |
| 61 | contracts | [lib.rs:358:5 - 358:31](contracts/index/src/lib.rs) |
| 62 | contracts | [lib.rs:386:18 - 386:31](contracts/index/src/lib.rs) |
| 63 | contracts | [lib.rs:393:23 - 393:57](contracts/index/src/lib.rs) |
| 68 | contracts | [lib.rs:442:30 - 442:57](contracts/index/src/lib.rs) |
| 71 | contracts | [lib.rs:493:12 - 493:48](contracts/index/src/lib.rs) |
| 72 | contracts | [lib.rs:496:19 - 496:55](contracts/index/src/lib.rs) |
| 73 | contracts | [lib.rs:497:22 - 497:58](contracts/index/src/lib.rs) |
| 74 | contracts | [lib.rs:501:29 - 501:46](contracts/index/src/lib.rs) |
| 75 | contracts | [lib.rs:501:58 - 501:73](contracts/index/src/lib.rs) |
| 76 | contracts | [lib.rs:505:30 - 505:57](contracts/index/src/lib.rs) |
| 77 | contracts | [lib.rs:517:25 - 517:53](contracts/index/src/lib.rs) |
| 78 | contracts | [lib.rs:518:12 - 518:47](contracts/index/src/lib.rs) |
| 79 | contracts | [lib.rs:519:21 - 519:47](contracts/index/src/lib.rs) |
| 80 | contracts | [lib.rs:524:19 - 524:52](contracts/index/src/lib.rs) |
| 81 | contracts | [lib.rs:525:23 - 525:34](contracts/index/src/lib.rs) |
| 82 | contracts | [lib.rs:542:5 - 542:58](contracts/index/src/lib.rs) |
| 83 | contracts | [lib.rs:582:12 - 582:73](contracts/index/src/lib.rs) |
| 86 | contracts | [lib.rs:618:31 - 618:57](contracts/index/src/lib.rs) |
| 87 | contracts | [lib.rs:639:12 - 639:54](contracts/index/src/lib.rs) |
| 89 | contracts | [lib.rs:723:22 - 723:98](contracts/index/src/lib.rs) |
| 90 | contracts | [lib.rs:735:13 - 735:36](contracts/index/src/lib.rs) |
| 91 | contracts | [lib.rs:742:37 - 742:69](contracts/index/src/lib.rs) |
| 92 | contracts | [lib.rs:745:35 - 745:51](contracts/index/src/lib.rs) |
| 93 | contracts | [lib.rs:771:22 - 771:35](contracts/index/src/lib.rs) |
| 94 | contracts | [lib.rs:776:23 - 776:49](contracts/index/src/lib.rs) |
| 95 | contracts | [lib.rs:780:37 - 780:53](contracts/index/src/lib.rs) |
| 96 | contracts | [lib.rs:783:35 - 783:54](contracts/index/src/lib.rs) |
| 97 | contracts | [lib.rs:809:12 - 809:47](contracts/index/src/lib.rs) |
| 99 | contracts | [lib.rs:869:25 - 869:51](contracts/index/src/lib.rs) |
| 100 | contracts | [lib.rs:878:21 - 878:42](contracts/index/src/lib.rs) |
| 109 | contracts | [lib.rs:896:22 - 896:35](contracts/index/src/lib.rs) |
| 110 | contracts | [lib.rs:903:43 - 903:62](contracts/index/src/lib.rs) |
| 111 | contracts | [lib.rs:949:19 - 949:53](contracts/index/src/lib.rs) |
| 112 | contracts | [lib.rs:950:9 - 950:43](contracts/index/src/lib.rs) |
| 113 | contracts | [lib.rs:959:25 - 959:51](contracts/index/src/lib.rs) |
| 114 | contracts | [lib.rs:961:21 - 961:45](contracts/index/src/lib.rs) |
| 115 | contracts | [lib.rs:963:9 - 963:50](contracts/index/src/lib.rs) |
| 116 | contracts | [lib.rs:980:9 - 980:56](contracts/index/src/lib.rs) |
| 131 | contracts | [risk.rs:30:17 - 30:32](contracts/weighted/src/risk.rs) |
| 132 | contracts | [risk.rs:35:5 - 35:55](contracts/weighted/src/risk.rs) |
| 133 | contracts | [risk.rs:43:34 - 43:51](contracts/weighted/src/risk.rs) |
| 134 | contracts | [risk.rs:50:48 - 50:64](contracts/weighted/src/risk.rs) |
| 135 | contracts | [risk.rs:68:29 - 68:69](contracts/weighted/src/risk.rs) |
| 136 | contracts | [risk.rs:73:24 - 73:41](contracts/weighted/src/risk.rs) |
| 137 | contracts | [risk.rs:75:22 - 75:55](contracts/weighted/src/risk.rs) |
| 138 | contracts | [risk.rs:76:24 - 76:64](contracts/weighted/src/risk.rs) |
| 139 | contracts | [risk.rs:82:13 - 82:36](contracts/weighted/src/risk.rs) |
| 140 | contracts | [risk.rs:85:9 - 85:74](contracts/weighted/src/risk.rs) |
| 141 | contracts | [risk.rs:85:28 - 85:67](contracts/weighted/src/risk.rs) |
| 142 | contracts | [risk.rs:92:9 - 92:68](contracts/weighted/src/risk.rs) |
| 144 | contracts | [lib.rs:335:9 - 335:34](contracts/weighted/src/lib.rs) |
| 145 | contracts | [lib.rs:359:5 - 359:98](contracts/weighted/src/lib.rs) |
| 146 | contracts | [lib.rs:363:5 - 363:31](contracts/weighted/src/lib.rs) |
| 147 | contracts | [basket.rs:42:9 - 42:24](contracts/weighted/src/basket.rs) |
| 148 | contracts | [lib.rs:407:24 - 407:83](contracts/weighted/src/lib.rs) |
| 149 | contracts | [lib.rs:408:21 - 408:51](contracts/weighted/src/lib.rs) |
| 155 | contracts | [lib.rs:468:30 - 468:57](contracts/weighted/src/lib.rs) |
| 158 | contracts | [lib.rs:520:12 - 520:69](contracts/weighted/src/lib.rs) |
| 159 | contracts | [lib.rs:523:19 - 523:62](contracts/weighted/src/lib.rs) |
| 160 | contracts | [lib.rs:524:22 - 524:58](contracts/weighted/src/lib.rs) |
| 161 | contracts | [lib.rs:528:38 - 528:53](contracts/weighted/src/lib.rs) |
| 162 | contracts | [lib.rs:529:27 - 529:59](contracts/weighted/src/lib.rs) |
| 163 | contracts | [lib.rs:532:13 - 532:47](contracts/weighted/src/lib.rs) |
| 164 | contracts | [lib.rs:538:30 - 538:57](contracts/weighted/src/lib.rs) |
| 165 | contracts | [lib.rs:540:46 - 540:61](contracts/weighted/src/lib.rs) |
| 166 | contracts | [lib.rs:551:25 - 551:53](contracts/weighted/src/lib.rs) |
| 167 | contracts | [lib.rs:552:12 - 552:47](contracts/weighted/src/lib.rs) |
| 168 | contracts | [lib.rs:553:21 - 553:47](contracts/weighted/src/lib.rs) |
| 169 | contracts | [lib.rs:558:19 - 558:52](contracts/weighted/src/lib.rs) |
| 170 | contracts | [lib.rs:559:23 - 559:34](contracts/weighted/src/lib.rs) |
| 171 | contracts | [lib.rs:563:25 - 563:42](contracts/weighted/src/lib.rs) |
| 172 | contracts | [lib.rs:567:13 - 567:57](contracts/weighted/src/lib.rs) |
| 173 | contracts | [lib.rs:583:5 - 583:58](contracts/weighted/src/lib.rs) |
| 174 | contracts | [lib.rs:598:8 - 598:69](contracts/weighted/src/lib.rs) |
| 179 | contracts | [lib.rs:697:31 - 697:57](contracts/weighted/src/lib.rs) |
| 180 | contracts | [lib.rs:718:12 - 718:54](contracts/weighted/src/lib.rs) |
| 182 | contracts | [lib.rs:811:21 - 811:97](contracts/weighted/src/lib.rs) |
| 183 | contracts | [lib.rs:823:13 - 823:35](contracts/weighted/src/lib.rs) |
| 184 | contracts | [lib.rs:830:37 - 830:69](contracts/weighted/src/lib.rs) |
| 185 | contracts | [lib.rs:833:35 - 833:51](contracts/weighted/src/lib.rs) |
| 186 | contracts | [lib.rs:859:21 - 859:34](contracts/weighted/src/lib.rs) |
| 187 | contracts | [lib.rs:864:23 - 864:48](contracts/weighted/src/lib.rs) |
| 188 | contracts | [lib.rs:867:29 - 867:95](contracts/weighted/src/lib.rs) |
| 189 | contracts | [lib.rs:871:28 - 871:45](contracts/weighted/src/lib.rs) |
| 190 | contracts | [lib.rs:872:37 - 872:53](contracts/weighted/src/lib.rs) |
| 191 | contracts | [lib.rs:875:35 - 875:54](contracts/weighted/src/lib.rs) |
| 192 | contracts | [lib.rs:901:12 - 901:47](contracts/weighted/src/lib.rs) |
| 194 | contracts | [lib.rs:961:25 - 961:51](contracts/weighted/src/lib.rs) |
| 195 | contracts | [lib.rs:970:21 - 970:42](contracts/weighted/src/lib.rs) |
| 204 | contracts | [lib.rs:994:24 - 994:37](contracts/weighted/src/lib.rs) |
| 205 | contracts | [lib.rs:997:43 - 997:62](contracts/weighted/src/lib.rs) |
| 206 | contracts | [lib.rs:1064:19 - 1064:60](contracts/weighted/src/lib.rs) |
| 207 | contracts | [lib.rs:1065:9 - 1065:43](contracts/weighted/src/lib.rs) |
| 208 | contracts | [lib.rs:1074:25 - 1074:51](contracts/weighted/src/lib.rs) |
| 209 | contracts | [lib.rs:1076:21 - 1076:45](contracts/weighted/src/lib.rs) |
| 210 | contracts | [lib.rs:1078:9 - 1078:50](contracts/weighted/src/lib.rs) |
| 211 | contracts | [lib.rs:1095:9 - 1095:56](contracts/weighted/src/lib.rs) |
| 224 | contracts | [lib.rs:145:13 - 145:48](contracts/guard/src/lib.rs) |
| 234 | contracts | [lib.rs:134:16 - 134:75](contracts/quorum/src/lib.rs) |
| 236 | contracts | [lib.rs:207:21 - 207:89](contracts/quorum/src/lib.rs) |
| 237 | contracts | [lib.rs:219:21 - 219:35](contracts/quorum/src/lib.rs) |
| 238 | contracts | [lib.rs:239:13 - 239:74](contracts/quorum/src/lib.rs) |



## MEV



### Front Running

**Impact:** Medium

**Issue:** The transferred amount should be checked against a minimum to prevent front-running

**Description:** This lint checks for potential front-running vulnerabilities in token transfers

[**Learn More**](Consider implementing a minimum amount check before the transfer)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 53 | contracts | [lib.rs:89:9 - 89:42](contracts/backing/src/lib.rs) |



## Best Practices



### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 16 | contracts | [lib.rs:137:5 - 137:44](contracts/oracle/src/lib.rs) |
| 17 | contracts | [lib.rs:212:5 - 212:57](contracts/oracle/src/lib.rs) |
| 18 | contracts | [lib.rs:202:5 - 202:51](contracts/oracle/src/lib.rs) |
| 23 | contracts | [lib.rs:110:5 - 110:86](contracts/factory/src/lib.rs) |
| 46 | contracts | [lib.rs:321:5 - 321:50](contracts/hedge/src/lib.rs) |
| 47 | contracts | [lib.rs:311:5 - 311:46](contracts/hedge/src/lib.rs) |
| 117 | contracts | [lib.rs:600:5 - 600:60](contracts/index/src/lib.rs) |
| 118 | contracts | [lib.rs:824:5 - 824:46](contracts/index/src/lib.rs) |
| 119 | contracts | [lib.rs:801:5 - 801:39](contracts/index/src/lib.rs) |
| 120 | contracts | [lib.rs:713:5 - 713:69](contracts/index/src/lib.rs) |
| 121 | contracts | [lib.rs:629:5 - 629:61](contracts/index/src/lib.rs) |
| 122 | contracts | [lib.rs:679:5 - 679:45](contracts/index/src/lib.rs) |
| 123 | contracts | [lib.rs:758:5 - 758:73](contracts/index/src/lib.rs) |
| 124 | contracts | [lib.rs:654:5 - 654:43](contracts/index/src/lib.rs) |
| 125 | contracts | [lib.rs:570:5 - 570:27](contracts/index/src/lib.rs) |
| 212 | contracts | [lib.rs:679:5 - 679:60](contracts/weighted/src/lib.rs) |
| 213 | contracts | [lib.rs:758:5 - 758:45](contracts/weighted/src/lib.rs) |
| 214 | contracts | [lib.rs:798:5 - 798:69](contracts/weighted/src/lib.rs) |
| 215 | contracts | [lib.rs:650:5 - 650:75](contracts/weighted/src/lib.rs) |
| 216 | contracts | [lib.rs:916:5 - 916:46](contracts/weighted/src/lib.rs) |
| 217 | contracts | [lib.rs:733:5 - 733:43](contracts/weighted/src/lib.rs) |
| 218 | contracts | [lib.rs:893:5 - 893:39](contracts/weighted/src/lib.rs) |
| 219 | contracts | [lib.rs:639:5 - 639:27](contracts/weighted/src/lib.rs) |
| 220 | contracts | [lib.rs:708:5 - 708:61](contracts/weighted/src/lib.rs) |
| 221 | contracts | [lib.rs:846:5 - 846:73](contracts/weighted/src/lib.rs) |
| 246 | contracts | [lib.rs:185:5 - 185:87](contracts/quorum/src/lib.rs) |


### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 19 | contracts | [lib.rs:137:27 - 137:43](contracts/oracle/src/lib.rs) |
| 20 | contracts | [lib.rs:229:29 - 229:48](contracts/oracle/src/lib.rs) |
| 130 | contracts | [lib.rs:72:29 - 72:48](contracts/lab-fixture/src/lib.rs) |
| 222 | contracts | [lib.rs:650:53 - 650:74](contracts/weighted/src/lib.rs) |
| 231 | contracts | [lib.rs:231:29 - 231:48](contracts/guard/src/lib.rs) |
| 232 | contracts | [lib.rs:225:30 - 225:49](contracts/guard/src/lib.rs) |
| 247 | contracts | [lib.rs:293:29 - 293:48](contracts/quorum/src/lib.rs) |
| 248 | contracts | [lib.rs:185:62 - 185:78](contracts/quorum/src/lib.rs) |


