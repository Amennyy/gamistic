#include "Player/PFPlayerController.h"

#include "EnhancedInputComponent.h"
#include "EnhancedInputSubsystems.h"
#include "InputActionValue.h"
#include "InputMappingContext.h"
#include "Player/PFCharacter.h"
#include "GameModes/PFTDMGameMode.h"
#include "Player/PFPlayerState.h"
#include "ProjectFrontline.h"

APFPlayerController::APFPlayerController()
{
	bReplicates = true;
	bShowMouseCursor = false;
}

void APFPlayerController::BeginPlay()
{
	Super::BeginPlay();

	if (IsLocalController())
	{
		if (UEnhancedInputLocalPlayerSubsystem* Subsystem =
			ULocalPlayer::GetSubsystem<UEnhancedInputLocalPlayerSubsystem>(GetLocalPlayer()))
		{
			if (DefaultMappingContext)
			{
				Subsystem->AddMappingContext(DefaultMappingContext, 0);
			}
		}
		if (!GetPlayerState<APFPlayerState>() || GetPlayerState<APFPlayerState>()->Callsign.IsEmpty())
		{
			ServerSetCallsign(FString::Printf(TEXT("OPERATOR-%03d"), FMath::RandRange(1, 999)));
		}
	}
}

void APFPlayerController::OnPossess(APawn* InPawn)
{
	Super::OnPossess(InPawn);
	SetInputMode(FInputModeGameOnly());
	bShowMouseCursor = false;
}

APFCharacter* APFPlayerController::GetPFCharacter() const
{
	return Cast<APFCharacter>(GetPawn());
}

void APFPlayerController::ServerSetCallsign_Implementation(const FString& Callsign)
{
	if (APFPlayerState* PS = GetPlayerState<APFPlayerState>())
	{
		PS->Callsign = Callsign.IsEmpty() ? TEXT("OPERATOR") : Callsign.Left(18);
	}
}

/* -------------------------------------------------------------------------- */
/* Input                                                                      */
/* -------------------------------------------------------------------------- */
void APFPlayerController::SetupInputComponent()
{
	Super::SetupInputComponent();

	UEnhancedInputComponent* Input = Cast<UEnhancedInputComponent>(InputComponent);
	if (!Input)
	{
		UE_LOG(LogFrontline, Warning, TEXT("Enhanced Input component missing; check DefaultInput.ini"));
		return;
	}

	if (MoveAction)		Input->BindAction(MoveAction, ETriggerEvent::Triggered, this, &APFPlayerController::Input_Move);
	if (LookAction)		Input->BindAction(LookAction, ETriggerEvent::Triggered, this, &APFPlayerController::Input_Look);
	if (JumpAction)
	{
		Input->BindAction(JumpAction, ETriggerEvent::Started, this, &APFPlayerController::Input_JumpStarted);
		Input->BindAction(JumpAction, ETriggerEvent::Completed, this, &APFPlayerController::Input_JumpCompleted);
	}
	if (CrouchAction)	Input->BindAction(CrouchAction, ETriggerEvent::Started, this, &APFPlayerController::Input_CrouchStarted);
	if (SprintAction)
	{
		Input->BindAction(SprintAction, ETriggerEvent::Started, this, &APFPlayerController::Input_SprintStarted);
		Input->BindAction(SprintAction, ETriggerEvent::Completed, this, &APFPlayerController::Input_SprintCompleted);
	}
	if (FireAction)
	{
		Input->BindAction(FireAction, ETriggerEvent::Started, this, &APFPlayerController::Input_FireStarted);
		Input->BindAction(FireAction, ETriggerEvent::Completed, this, &APFPlayerController::Input_FireCompleted);
	}
	if (AimAction)
	{
		Input->BindAction(AimAction, ETriggerEvent::Started, this, &APFPlayerController::Input_AimStarted);
		Input->BindAction(AimAction, ETriggerEvent::Completed, this, &APFPlayerController::Input_AimCompleted);
	}
	if (ReloadAction)	Input->BindAction(ReloadAction, ETriggerEvent::Started, this, &APFPlayerController::Input_Reload);
	if (SlotOneAction)	Input->BindAction(SlotOneAction, ETriggerEvent::Started, this, &APFPlayerController::Input_SlotOne);
	if (SlotTwoAction)	Input->BindAction(SlotTwoAction, ETriggerEvent::Started, this, &APFPlayerController::Input_SlotTwo);
	if (SlotThreeAction)Input->BindAction(SlotThreeAction, ETriggerEvent::Started, this, &APFPlayerController::Input_SlotThree);
	if (ScoreboardAction)
	{
		Input->BindAction(ScoreboardAction, ETriggerEvent::Started, this, &APFPlayerController::Input_ScoreboardStarted);
		Input->BindAction(ScoreboardAction, ETriggerEvent::Completed, this, &APFPlayerController::Input_ScoreboardCompleted);
	}
}

void APFPlayerController::Input_Move(const FInputActionValue& Value)
{
	const FVector2D Axis = Value.Get<FVector2D>() + VirtualMoveAxis;
	if (APFCharacter* Character = GetPFCharacter())
	{
		if (!FMath::IsNearlyZero(Axis.X))
		{
			Character->AddMovementInput(Character->GetActorForwardVector(), Axis.X);
		}
		if (!FMath::IsNearlyZero(Axis.Y))
		{
			Character->AddMovementInput(Character->GetActorRightVector(), Axis.Y);
		}
		if (Axis.X < -0.1f)
		{
			Character->SetSprinting(false);
		}
	}
}

void APFPlayerController::Input_Look(const FInputActionValue& Value)
{
	const FVector2D Axis = Value.Get<FVector2D>() + VirtualLookAxis;
	AddYawInput(Axis.X);
	AddPitchInput(Axis.Y);
}

void APFPlayerController::Input_JumpStarted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->Jump();
	}
}

void APFPlayerController::Input_JumpCompleted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->StopJumping();
	}
}

void APFPlayerController::Input_CrouchStarted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		if (Character->IsSprinting())
		{
			Character->TrySlide();
		}
		else
		{
			Character->SetCrouching(!Character->bIsCrouched);
		}
	}
}

void APFPlayerController::Input_SprintStarted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->SetSprinting(true);
	}
}

void APFPlayerController::Input_SprintCompleted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->SetSprinting(false);
	}
}

void APFPlayerController::Input_FireStarted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->StartFire();
	}
}

void APFPlayerController::Input_FireCompleted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->StopFire();
	}
}

void APFPlayerController::Input_AimStarted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->SetAiming(true);
	}
}

void APFPlayerController::Input_AimCompleted()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->SetAiming(false);
	}
}

void APFPlayerController::Input_Reload()
{
	if (APFCharacter* Character = GetPFCharacter())
	{
		Character->ReloadWeapon();
	}
}

void APFPlayerController::Input_SlotOne()
{
	if (APFCharacter* Character = GetPFCharacter()) Character->EquipSlot(0);
}

void APFPlayerController::Input_SlotTwo()
{
	if (APFCharacter* Character = GetPFCharacter()) Character->EquipSlot(1);
}

void APFPlayerController::Input_SlotThree()
{
	if (APFCharacter* Character = GetPFCharacter()) Character->EquipSlot(2);
}

void APFPlayerController::Input_ScoreboardStarted()
{
	bScoreboardVisible = true;
	BP_OnScoreboardToggled(true);
}

void APFPlayerController::Input_ScoreboardCompleted()
{
	bScoreboardVisible = false;
	BP_OnScoreboardToggled(false);
}

/* -------------------------------------------------------------------------- */
/* Touch                                                                      */
/* -------------------------------------------------------------------------- */
void APFPlayerController::SetVirtualMove(const FVector2D& Axis)
{
	VirtualMoveAxis = Axis.GetClampedToMaxSize(1.f);
}

void APFPlayerController::SetVirtualLook(const FVector2D& Axis)
{
	VirtualLookAxis = Axis.GetClampedToMaxSize(1.f);
}

/* -------------------------------------------------------------------------- */
/* Death / results                                                            */
/* -------------------------------------------------------------------------- */
void APFPlayerController::ClientNotifyDeath_Implementation(AController* Killer)
{
	BP_OnLocalDeath(Killer);
}

void APFPlayerController::ServerRequestRespawn_Implementation()
{
	// The game mode owns the respawn clock, so a client cannot skip the timer.
	if (APFTDMGameMode* GameMode = GetWorld()->GetAuthGameMode<APFTDMGameMode>())
	{
		GameMode->RequestRespawn(this);
	}
}

void APFPlayerController::ClientNotifyMatchResult_Implementation(EPFTeam WinningTeam, int32 HaldenScore, int32 VarkaanScore)
{
	BP_OnMatchResult(WinningTeam, HaldenScore, VarkaanScore);
}
